import OpenAI from 'openai';

// =========================================================================
// ERROR CLASSIFICATION
// =========================================================================

export const LLM_ERROR_KINDS = {
  QUOTA_EXHAUSTED: 'QUOTA_EXHAUSTED',
  RATE_LIMIT: 'RATE_LIMIT',
  TIMEOUT: 'TIMEOUT',
  MALFORMED_JSON: 'MALFORMED_JSON',
  NETWORK_ERROR: 'NETWORK_ERROR',
  HTTP_ERROR: 'HTTP_ERROR',
  NOT_CONFIGURED: 'NOT_CONFIGURED',
  EMPTY_RESPONSE: 'EMPTY_RESPONSE',
  UNKNOWN: 'UNKNOWN',
};

export class LLMError extends Error {
  constructor(message, { kind = LLM_ERROR_KINDS.UNKNOWN, provider = 'unknown', model = '', status = null, retryable = false, cause = null } = {}) {
    super(message);
    this.name = 'LLMError';
    this.kind = kind;
    this.provider = provider;
    this.model = model;
    this.status = status;
    this.retryable = retryable;
    if (cause) this.cause = cause;
  }
}

export function classifyLLMError(err, { provider = 'unknown', model = '' } = {}) {
  if (err instanceof LLMError) return err;

  const status = Number(err?.status || err?.statusCode || err?.response?.status || 0) || null;
  const rawMsg = String(err?.message || err || 'Unknown LLM error');
  const msg = rawMsg.toLowerCase();

  if (
    msg.includes('free-models-per-day') ||
    msg.includes('insufficient credits') ||
    msg.includes('quota exceeded') ||
    msg.includes('daily limit') ||
    msg.includes('billing') ||
    status === 402
  ) {
    return new LLMError(rawMsg, {
      kind: LLM_ERROR_KINDS.QUOTA_EXHAUSTED,
      provider,
      model,
      status,
      retryable: false,
      cause: err,
    });
  }

  if (
    status === 429 ||
    msg.includes('rate limit') ||
    msg.includes('rate-limited') ||
    msg.includes('too many requests') ||
    msg.includes('resource exhausted') ||
    msg.includes('overloaded')
  ) {
    return new LLMError(rawMsg, {
      kind: LLM_ERROR_KINDS.RATE_LIMIT,
      provider,
      model,
      status: status || 429,
      retryable: true,
      cause: err,
    });
  }

  if (
    err?.name === 'TimeoutError' ||
    err?.name === 'AbortError' ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('aborted')
  ) {
    return new LLMError(rawMsg, {
      kind: LLM_ERROR_KINDS.TIMEOUT,
      provider,
      model,
      status,
      retryable: true,
      cause: err,
    });
  }

  if (
    msg.includes('no json object') ||
    msg.includes('malformed json') ||
    msg.includes('unexpected token') ||
    err instanceof SyntaxError
  ) {
    return new LLMError(rawMsg, {
      kind: LLM_ERROR_KINDS.MALFORMED_JSON,
      provider,
      model,
      status,
      retryable: true,
      cause: err,
    });
  }

  if (msg.includes('empty response')) {
    return new LLMError(rawMsg, {
      kind: LLM_ERROR_KINDS.EMPTY_RESPONSE,
      provider,
      model,
      status,
      retryable: true,
      cause: err,
    });
  }

  if (
    msg.includes('enotfound') ||
    msg.includes('econnreset') ||
    msg.includes('econnrefused') ||
    msg.includes('fetch failed') ||
    msg.includes('socket hang up') ||
    msg.includes('network')
  ) {
    return new LLMError(rawMsg, {
      kind: LLM_ERROR_KINDS.NETWORK_ERROR,
      provider,
      model,
      status,
      retryable: true,
      cause: err,
    });
  }

  if (status && status >= 500) {
    return new LLMError(rawMsg, {
      kind: LLM_ERROR_KINDS.HTTP_ERROR,
      provider,
      model,
      status,
      retryable: true,
      cause: err,
    });
  }

  return new LLMError(rawMsg, {
    kind: status ? LLM_ERROR_KINDS.HTTP_ERROR : LLM_ERROR_KINDS.UNKNOWN,
    provider,
    model,
    status,
    retryable: false,
    cause: err,
  });
}

// =========================================================================
// CONCURRENCY LIMITER & COOLDOWNS
// =========================================================================

class Semaphore {
  constructor(maxConcurrent) {
    this.maxConcurrent = Math.max(1, maxConcurrent);
    this.active = 0;
    this.queue = [];
  }

  async acquire() {
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return;
    }
    await new Promise((resolve) => this.queue.push(resolve));
    this.active += 1;
  }

  release() {
    this.active = Math.max(0, this.active - 1);
    const next = this.queue.shift();
    if (next) next();
  }

  async run(fn) {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }
}

const DEFAULT_MAX_CONCURRENCY = Number(process.env.LLM_MAX_CONCURRENCY) || 3;
// NOTE: Both llmSemaphore and cooldown Maps are PROCESS-LOCAL.
// This is fine for a single-instance pilot, but horizontal scaling across multiple
// Render instances requires a distributed limiter (e.g. Redis) for global enforcement.
const llmSemaphore = new Semaphore(DEFAULT_MAX_CONCURRENCY);

const providerCooldowns = new Map(); // provider/key -> timestamp ms
const modelCooldowns = new Map(); // `${provider}:${model}` -> timestamp ms

// Rolling in-process observability counters & recent trace buffer
const routerMetrics = {
  totalCalls: 0,
  succeededCalls: 0,
  failedCalls: 0,
  fallbackEvents: 0,
  malformedJsonCount: 0,
  totalDurationMs: 0,
  totalPromptTokens: 0,
  totalCompletionTokens: 0,
  totalEstimatedCostUsd: 0,
};
const recentTraces = []; // capped at 50 entries

// Approximate USD per 1M tokens (0 for free-tier models; conservative estimates otherwise)
const MODEL_PRICING_PER_1M = {
  'gemini-flash-latest': { input: 0.1, output: 0.4 },
  'gemini-flash-lite-latest': { input: 0.05, output: 0.2 },
  'gemini-3.1-flash-lite-preview': { input: 0.05, output: 0.2 },
  'gemini-3-flash-preview': { input: 0.1, output: 0.4 },
};

function estimateCostUsd(model = '', promptTokens = 0, completionTokens = 0) {
  const m = String(model || '').toLowerCase();
  if (m.includes(':free') || m === 'openrouter/free') return 0;
  const pricingKey = Object.keys(MODEL_PRICING_PER_1M).find((k) => m.includes(k));
  if (!pricingKey) return 0;
  const p = MODEL_PRICING_PER_1M[pricingKey];
  return Number((((promptTokens * p.input) + (completionTokens * p.output)) / 1_000_000).toFixed(6));
}

function recordTrace(trace) {
  routerMetrics.totalCalls += 1;
  routerMetrics.totalDurationMs += trace.durationMs || 0;
  routerMetrics.fallbackEvents += trace.fallbackCount || 0;
  if (trace.ok) {
    routerMetrics.succeededCalls += 1;
  } else {
    routerMetrics.failedCalls += 1;
    if (trace.errorKind === LLM_ERROR_KINDS.MALFORMED_JSON) {
      routerMetrics.malformedJsonCount += 1;
    }
  }
  routerMetrics.totalPromptTokens += trace.promptTokens || 0;
  routerMetrics.totalCompletionTokens += trace.completionTokens || 0;
  routerMetrics.totalEstimatedCostUsd = Number(
    (routerMetrics.totalEstimatedCostUsd + (trace.estimatedCostUsd || 0)).toFixed(6)
  );
  recentTraces.push(trace);
  if (recentTraces.length > 50) recentTraces.shift();
}

export function getRecentLLMTraces(limit = 20) {
  return recentTraces.slice(-limit).reverse();
}

function isInCooldown(map, key) {
  const until = map.get(key) || 0;
  return Date.now() < until;
}

function setCooldown(map, key, durationMs) {
  map.set(key, Date.now() + durationMs);
}

function getOpenRouterApiKeys() {
  const candidates = [
    { label: 'OPENROUTER_API_KEY', key: process.env.OPENROUTER_API_KEY },
    { label: 'OPENROUTER_API_KEY_FALLBACK', key: process.env.OPENROUTER_API_KEY_FALLBACK },
    { label: 'OPENROUTER_API_KEY_2', key: process.env.OPENROUTER_API_KEY_2 },
    { label: 'OPENROUTER_API_KEY_3', key: process.env.OPENROUTER_API_KEY_3 },
  ];

  // Optional comma-separated list: OPENROUTER_API_KEYS=sk-or-...,sk-or-...
  if (process.env.OPENROUTER_API_KEYS) {
    const extras = process.env.OPENROUTER_API_KEYS.split(',');
    extras.forEach((k, idx) => {
      candidates.push({ label: `OPENROUTER_API_KEYS[${idx}]`, key: k });
    });
  }

  const seen = new Set();
  const keys = [];
  for (const item of candidates) {
    const cleaned = String(item.key || '').trim();
    if (!cleaned || cleaned.includes('your_') || seen.has(cleaned)) continue;
    seen.add(cleaned);
    keys.push({ label: item.label, key: cleaned });
  }
  return keys;
}

export function getLLMHealthSnapshot() {
  const now = Date.now();
  const activeProviderCooldowns = {};
  for (const [k, until] of providerCooldowns.entries()) {
    if (until > now) activeProviderCooldowns[k] = Math.ceil((until - now) / 1000);
  }
  const activeModelCooldowns = {};
  for (const [k, until] of modelCooldowns.entries()) {
    if (until > now) activeModelCooldowns[k] = Math.ceil((until - now) / 1000);
  }
  return {
    scope: 'process-local',
    maxConcurrency: llmSemaphore.maxConcurrent,
    activeRequests: llmSemaphore.active,
    queuedRequests: llmSemaphore.queue.length,
    openRouterKeysConfigured: getOpenRouterApiKeys().length,
    providerCooldownSeconds: activeProviderCooldowns,
    modelCooldownSeconds: activeModelCooldowns,
    metrics: {
      ...routerMetrics,
      avgDurationMs:
        routerMetrics.totalCalls > 0
          ? Math.round(routerMetrics.totalDurationMs / routerMetrics.totalCalls)
          : 0,
    },
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeBackoffMs(attempt, baseMs = 600, maxMs = 4000) {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, attempt));
  const jitter = Math.floor(Math.random() * 250);
  return exp + jitter;
}

// =========================================================================
// JSON SANITIZATION & EXTRACTION
// =========================================================================

/**
 * Escapes raw control newlines/tabs only inside JSON string literals,
 * correctly respecting backslash escape sequences (e.g., \", \\).
 */
export function sanitizeJsonStringLiterals(input) {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        out += ch;
        inString = false;
        continue;
      }
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
      const code = ch.charCodeAt(0);
      if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') {
        inString = true;
      }
      out += ch;
    }
  }
  return out;
}

function salvageArrayItems(arrText) {
  const items = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let itemStart = -1;

  for (let i = 0; i < arrText.length; i++) {
    const ch = arrText[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) itemStart = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0 && itemStart !== -1) {
        try {
          items.push(JSON.parse(arrText.slice(itemStart, i + 1)));
        } catch {
          // skip partial item
        }
        itemStart = -1;
      }
    }
  }
  return items;
}

/**
 * Extracts and parses a JSON object or array from an LLM response,
 * with trailing-comma repair and truncated-array salvage.
 */
export function extractJSON(text) {
  const cleaned = String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '')
    .trim();

  const firstBrace = cleaned.indexOf('{');
  const firstBracket = cleaned.indexOf('[');
  let start = -1;
  let end = -1;

  if (firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace)) {
    start = firstBracket;
    end = cleaned.lastIndexOf(']');
  } else if (firstBrace !== -1) {
    start = firstBrace;
    end = cleaned.lastIndexOf('}');
  }

  if (start === -1 || end === -1 || end <= start) {
    throw new LLMError('No JSON object or array found in model output.', {
      kind: LLM_ERROR_KINDS.MALFORMED_JSON,
      retryable: true,
    });
  }

  const jsonStr = sanitizeJsonStringLiterals(cleaned.slice(start, end + 1));

  try {
    return JSON.parse(jsonStr);
  } catch {
    const repaired = jsonStr.replace(/,\s*([\]}])/g, '$1');
    try {
      return JSON.parse(repaired);
    } catch {
      const sectionsKeyIdx = repaired.indexOf('"sections"');
      if (sectionsKeyIdx !== -1) {
        const arrStart = repaired.indexOf('[', sectionsKeyIdx);
        if (arrStart !== -1) {
          const salvaged = salvageArrayItems(repaired.slice(arrStart));
          if (salvaged.length > 0) return { sections: salvaged };
        }
      }
      if (repaired.startsWith('[')) {
        const salvaged = salvageArrayItems(repaired);
        if (salvaged.length > 0) return salvaged;
      }
      throw new LLMError('Malformed JSON could not be repaired', {
        kind: LLM_ERROR_KINDS.MALFORMED_JSON,
        retryable: true,
      });
    }
  }
}

// =========================================================================
// PROVIDER CALLERS WITH BOUNDED RETRIES & COOLDOWNS
// =========================================================================

const OPENROUTER_FREE_MODELS = [
  'nvidia/nemotron-3.5-lightning:free',
  'nvidia/nemotron-3.5-super-vl:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
  'openrouter/free',
];

const GEMINI_SYNTHESIS_MODELS = [
  'gemini-flash-latest',
  'gemini-flash-lite-latest',
  'gemini-3.1-flash-lite-preview',
  'gemini-3-flash-preview',
];

const GEMINI_FAST_MODELS = [
  'gemini-flash-lite-latest',
  'gemini-3.1-flash-lite-preview',
  'gemini-flash-latest',
];

const QUOTA_COOLDOWN_MS = 15 * 60_000;
const RATE_LIMIT_MODEL_COOLDOWN_MS = 45_000;
const DEFAULT_RETRIES_PER_MODEL = 1; // 1 retry = 2 total attempts per model

async function executeWithRetry(fn, { provider, model, retries = DEFAULT_RETRIES_PER_MODEL }) {
  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      const classified = classifyLLMError(err, { provider, model });
      lastError = classified;

      if (classified.kind === LLM_ERROR_KINDS.QUOTA_EXHAUSTED) {
        throw classified;
      }
      if (!classified.retryable || attempt >= retries) {
        throw classified;
      }
      const waitMs = computeBackoffMs(attempt);
      console.warn(
        `[LLM Router] ${provider}/${model} [${classified.kind}] attempt ${attempt + 1}/${retries + 1} failed; retrying in ${waitMs}ms...`
      );
      await sleep(waitMs);
    }
  }
  throw lastError;
}

async function callOpenRouter(prompt, systemInstruction, { isJson, temperature, maxTokens, fast, retries }) {
  const apiKeys = getOpenRouterApiKeys();
  if (apiKeys.length === 0) {
    throw new LLMError('OPENROUTER_API_KEY not configured', {
      kind: LLM_ERROR_KINDS.NOT_CONFIGURED,
      provider: 'openrouter',
    });
  }

  const timeoutMs = fast ? 35000 : 75000;
  let lastError = null;

  for (let keyIdx = 0; keyIdx < apiKeys.length; keyIdx++) {
    const { label: keyLabel, key: apiKey } = apiKeys[keyIdx];
    const keyCooldownId = `openrouter:${keyLabel}`;
    if (isInCooldown(providerCooldowns, keyCooldownId)) {
      continue;
    }

    const openai = new OpenAI({
      apiKey,
      baseURL: 'https://openrouter.ai/api/v1',
      timeout: timeoutMs,
      maxRetries: 0, // We manage bounded retries & backoff ourselves
      defaultHeaders: {
        'HTTP-Referer': process.env.PUBLIC_BASE_URL || 'http://localhost:5000',
        'X-Title': 'ConsultIt Research Engine',
      },
    });

    for (const model of OPENROUTER_FREE_MODELS) {
      const modelKey = `${keyCooldownId}:${model}`;
      if (isInCooldown(modelCooldowns, modelKey)) {
        continue;
      }

      try {
        return await executeWithRetry(
          async () => {
            const reqBody = {
              model,
              temperature,
              max_tokens: maxTokens,
              messages: [
                { role: 'system', content: systemInstruction },
                { role: 'user', content: prompt },
              ],
            };
            if (model.includes('nemotron-3.5') || model.includes('reasoning')) {
              reqBody.reasoning = { effort: 'none' };
            }
            if (isJson) {
              reqBody.response_format = { type: 'json_object' };
            }

            let response;
            try {
              response = await openai.chat.completions.create(reqBody, {
                signal: AbortSignal.timeout(timeoutMs),
              });
            } catch (rfErr) {
              if (isJson && String(rfErr?.message || '').toLowerCase().includes('response_format')) {
                delete reqBody.response_format;
                response = await openai.chat.completions.create(reqBody, {
                  signal: AbortSignal.timeout(timeoutMs),
                });
              } else {
                throw rfErr;
              }
            }

            const msg = response?.choices?.[0]?.message;
            const text = msg?.content?.trim() || msg?.reasoning?.trim();
            if (!text) {
              throw new LLMError(`Empty response from ${model}`, {
                kind: LLM_ERROR_KINDS.EMPTY_RESPONSE,
                provider: 'openrouter',
                model,
                retryable: true,
              });
            }

            const data = isJson ? extractJSON(text) : text;
            const usage = response?.usage || {};
            const promptTokens = Number(usage.prompt_tokens) || 0;
            const completionTokens = Number(usage.completion_tokens) || 0;
            const modelUsed = response.model || model;
            return {
              data,
              modelUsed,
              provider: 'openrouter',
              keyUsed: keyLabel,
              usage: {
                promptTokens,
                completionTokens,
                totalTokens: Number(usage.total_tokens) || promptTokens + completionTokens,
                estimatedCostUsd: estimateCostUsd(modelUsed, promptTokens, completionTokens),
              },
            };
          },
          { provider: 'openrouter', model, retries }
        );
      } catch (err) {
        const classified = classifyLLMError(err, { provider: 'openrouter', model });
        lastError = classified;

        if (classified.kind === LLM_ERROR_KINDS.QUOTA_EXHAUSTED) {
          setCooldown(providerCooldowns, keyCooldownId, QUOTA_COOLDOWN_MS);
          const hasNextKey = keyIdx < apiKeys.length - 1;
          console.warn(
            `[LLM Router] OpenRouter ${keyLabel} quota exhausted; cooling down for 15m and failing over to ${
              hasNextKey ? 'next OpenRouter key' : 'Gemini'
            }.`
          );
          break;
        }
        if (classified.kind === LLM_ERROR_KINDS.RATE_LIMIT) {
          setCooldown(modelCooldowns, modelKey, RATE_LIMIT_MODEL_COOLDOWN_MS);
        }
        console.warn(`[LLM Router] OpenRouter (${keyLabel}) ${model} failed [${classified.kind}]: ${classified.message}`);
      }
    }
  }

  throw (
    lastError ||
    new LLMError('All OpenRouter keys/models failed or are in cooldown', {
      kind: LLM_ERROR_KINDS.QUOTA_EXHAUSTED,
      provider: 'openrouter',
    })
  );
}

async function callGemini(prompt, systemInstruction, { isJson, temperature, maxTokens, fast, retries }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.includes('your_')) {
    throw new LLMError('GEMINI_API_KEY not configured', {
      kind: LLM_ERROR_KINDS.NOT_CONFIGURED,
      provider: 'gemini',
    });
  }
  if (isInCooldown(providerCooldowns, 'gemini')) {
    throw new LLMError('Gemini provider is in cooldown after quota exhaustion', {
      kind: LLM_ERROR_KINDS.QUOTA_EXHAUSTED,
      provider: 'gemini',
    });
  }

  const models = fast ? GEMINI_FAST_MODELS : GEMINI_SYNTHESIS_MODELS;
  const timeoutMs = fast ? 35000 : 90000;

  let lastError = null;
  for (const model of models) {
    const modelKey = `gemini:${model}`;
    if (isInCooldown(modelCooldowns, modelKey)) {
      continue;
    }

    try {
      return await executeWithRetry(
        async () => {
          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                system_instruction: { parts: [{ text: systemInstruction }] },
                contents: [{ role: 'user', parts: [{ text: prompt }] }],
                generationConfig: {
                  temperature,
                  maxOutputTokens: maxTokens,
                  ...(isJson ? { responseMimeType: 'application/json' } : {}),
                },
              }),
              signal: AbortSignal.timeout(timeoutMs),
            }
          );

          const json = await res.json().catch(() => ({}));
          if (!res.ok) {
            const errMsg = json?.error?.message || `Gemini HTTP ${res.status}`;
            const e = new Error(errMsg);
            e.status = res.status;
            throw e;
          }

          const parts = json?.candidates?.[0]?.content?.parts || [];
          const text = parts
            .map((p) => p.text || '')
            .join('')
            .trim();
          if (!text) {
            throw new LLMError(`Empty response from Gemini ${model}`, {
              kind: LLM_ERROR_KINDS.EMPTY_RESPONSE,
              provider: 'gemini',
              model,
              retryable: true,
            });
          }

          const data = isJson ? extractJSON(text) : text;
          const u = json?.usageMetadata || {};
          const promptTokens = Number(u.promptTokenCount) || 0;
          const completionTokens = Number(u.candidatesTokenCount) || 0;
          return {
            data,
            modelUsed: `google/${model}`,
            provider: 'gemini',
            usage: {
              promptTokens,
              completionTokens,
              totalTokens: Number(u.totalTokenCount) || promptTokens + completionTokens,
              estimatedCostUsd: estimateCostUsd(model, promptTokens, completionTokens),
            },
          };
        },
        { provider: 'gemini', model, retries }
      );
    } catch (err) {
      const classified = classifyLLMError(err, { provider: 'gemini', model });
      lastError = classified;

      if (classified.kind === LLM_ERROR_KINDS.QUOTA_EXHAUSTED) {
        // Cool down ONLY this model so other Gemini models with separate daily quotas can still run
        setCooldown(modelCooldowns, modelKey, QUOTA_COOLDOWN_MS);
        console.warn(`[LLM Router] Gemini ${model} quota exhausted; cooling down model for 15m and trying next model.`);
        continue;
      }
      if (classified.kind === LLM_ERROR_KINDS.RATE_LIMIT) {
        setCooldown(modelCooldowns, modelKey, RATE_LIMIT_MODEL_COOLDOWN_MS);
      }
      console.warn(`[LLM Router] Gemini ${model} failed [${classified.kind}]: ${classified.message}`);
    }
  }

  throw (
    lastError ||
    new LLMError('All Gemini models failed or are in cooldown', {
      kind: LLM_ERROR_KINDS.RATE_LIMIT,
      provider: 'gemini',
    })
  );
}

/**
 * Unified LLM caller with:
 *  - global bounded concurrency (prevents burst 429 storms)
 *  - bounded retries + exponential backoff with jitter
 *  - per-provider & per-model cooldowns
 *  - distinct error classification (QUOTA_EXHAUSTED, RATE_LIMIT, TIMEOUT, MALFORMED_JSON, etc.)
 */
export async function callUnifiedLLM(
  prompt,
  systemInstruction,
  {
    isJson = false,
    temperature = 0.25,
    maxTokens = 6000,
    fast = false,
    retries = DEFAULT_RETRIES_PER_MODEL,
    traceContext = null,
    onTrace = null,
  } = {}
) {
  return llmSemaphore.run(async () => {
    const startMs = Date.now();
    const errors = [];
    const errorKinds = [];
    let attempts = 0;

    const finalizeTrace = (payload) => {
      const trace = {
        timestamp: new Date().toISOString(),
        jobId: traceContext?.jobId || null,
        stage: traceContext?.stage || null,
        inputVersion: traceContext?.inputVersion || null,
        durationMs: Date.now() - startMs,
        fallbackCount: Math.max(0, attempts - 1),
        ...payload,
      };
      recordTrace(trace);
      if (typeof onTrace === 'function') {
        try {
          onTrace(trace);
        } catch {
          // Never fail LLM response due to trace sink error
        }
      }
      return trace;
    };

    if (getOpenRouterApiKeys().length > 0) {
      attempts += 1;
      try {
        const result = await callOpenRouter(prompt, systemInstruction, { isJson, temperature, maxTokens, fast, retries });
        const trace = finalizeTrace({
          ok: true,
          provider: result.provider,
          model: result.modelUsed,
          promptTokens: result.usage?.promptTokens || 0,
          completionTokens: result.usage?.completionTokens || 0,
          totalTokens: result.usage?.totalTokens || 0,
          estimatedCostUsd: result.usage?.estimatedCostUsd || 0,
          errorKind: null,
        });
        return { ...result, trace };
      } catch (err) {
        const classified = classifyLLMError(err, { provider: 'openrouter' });
        errors.push(`OpenRouter[${classified.kind}]: ${classified.message}`);
        errorKinds.push(classified.kind);
      }
    }

    if (
      process.env.GEMINI_API_KEY &&
      !process.env.GEMINI_API_KEY.includes('your_') &&
      !isInCooldown(providerCooldowns, 'gemini')
    ) {
      attempts += 1;
      try {
        const result = await callGemini(prompt, systemInstruction, { isJson, temperature, maxTokens, fast, retries });
        const trace = finalizeTrace({
          ok: true,
          provider: result.provider,
          model: result.modelUsed,
          promptTokens: result.usage?.promptTokens || 0,
          completionTokens: result.usage?.completionTokens || 0,
          totalTokens: result.usage?.totalTokens || 0,
          estimatedCostUsd: result.usage?.estimatedCostUsd || 0,
          errorKind: null,
        });
        return { ...result, trace };
      } catch (err) {
        const classified = classifyLLMError(err, { provider: 'gemini' });
        errors.push(`Gemini[${classified.kind}]: ${classified.message}`);
        errorKinds.push(classified.kind);
      }
    }

    const primaryKind = errorKinds.includes(LLM_ERROR_KINDS.QUOTA_EXHAUSTED)
      ? LLM_ERROR_KINDS.QUOTA_EXHAUSTED
      : errorKinds.includes(LLM_ERROR_KINDS.RATE_LIMIT)
      ? LLM_ERROR_KINDS.RATE_LIMIT
      : errorKinds.includes(LLM_ERROR_KINDS.TIMEOUT)
      ? LLM_ERROR_KINDS.TIMEOUT
      : errorKinds.includes(LLM_ERROR_KINDS.MALFORMED_JSON)
      ? LLM_ERROR_KINDS.MALFORMED_JSON
      : errors.length === 0
      ? LLM_ERROR_KINDS.NOT_CONFIGURED
      : LLM_ERROR_KINDS.UNKNOWN;

    finalizeTrace({
      ok: false,
      provider: 'router',
      model: 'none',
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      errorKind: primaryKind,
    });

    throw new LLMError(
      `All AI providers failed (${errors.join(' | ') || 'No API keys configured or all providers in cooldown'})`,
      { kind: primaryKind, provider: 'router', retryable: false }
    );
  });
}

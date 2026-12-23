import OpenAI from 'openai';

let openRouterExhaustedUntil = 0;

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
    throw new Error('No JSON object or array found in model output.');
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
      throw new Error('Malformed JSON could not be repaired');
    }
  }
}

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

async function callOpenRouter(prompt, systemInstruction, { isJson, temperature, maxTokens }) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey || apiKey.includes('your_')) {
    throw new Error('OPENROUTER_API_KEY not configured');
  }
  if (Date.now() < openRouterExhaustedUntil) {
    throw new Error('OpenRouter daily free quota in cooldown');
  }

  const openai = new OpenAI({
    apiKey,
    baseURL: 'https://openrouter.ai/api/v1',
    defaultHeaders: {
      'HTTP-Referer': 'http://localhost:5000',
      'X-Title': 'ConsultIt Research Engine',
    },
  });

  let lastError = null;
  for (const model of OPENROUTER_FREE_MODELS) {
    try {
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
        response = await openai.chat.completions.create(reqBody);
      } catch (rfErr) {
        if (isJson && String(rfErr?.message || '').toLowerCase().includes('response_format')) {
          delete reqBody.response_format;
          response = await openai.chat.completions.create(reqBody);
        } else {
          throw rfErr;
        }
      }

      const msg = response?.choices?.[0]?.message;
      const text = msg?.content?.trim() || msg?.reasoning?.trim();
      if (!text) throw new Error(`Empty response from ${model}`);

      const data = isJson ? extractJSON(text) : text;
      return { data, modelUsed: response.model || model };
    } catch (err) {
      lastError = err;
      const msg = (err.message || '').toLowerCase();
      if (msg.includes('free-models-per-day') || msg.includes('insufficient credits')) {
        openRouterExhaustedUntil = Date.now() + 15 * 60_000;
        console.warn('[LLM Router] OpenRouter daily free quota reached; failing over to Gemini.');
        break;
      }
      console.warn(`[LLM Router] OpenRouter ${model} failed: ${err.message}`);
    }
  }

  throw lastError || new Error('All OpenRouter models failed');
}

async function callGemini(prompt, systemInstruction, { isJson, temperature, maxTokens, fast }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.includes('your_')) {
    throw new Error('GEMINI_API_KEY not configured');
  }

  const models = fast ? GEMINI_FAST_MODELS : GEMINI_SYNTHESIS_MODELS;
  const timeoutMs = fast ? 35000 : 90000;

  let lastError = null;
  for (const model of models) {
    try {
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

      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.message || `Gemini HTTP ${res.status}`);
      }

      const parts = json?.candidates?.[0]?.content?.parts || [];
      const text = parts
        .map((p) => p.text || '')
        .join('')
        .trim();
      if (!text) throw new Error(`Empty response from Gemini ${model}`);

      const data = isJson ? extractJSON(text) : text;
      return { data, modelUsed: `google/${model}` };
    } catch (err) {
      lastError = err;
      console.warn(`[LLM Router] Gemini ${model} failed: ${err.message}`);
    }
  }

  throw lastError || new Error('All Gemini models failed');
}

/**
 * Unified LLM caller: tries OpenRouter (when free quota available), then automatically
 * fails over to Google Gemini API.
 */
export async function callUnifiedLLM(
  prompt,
  systemInstruction,
  { isJson = false, temperature = 0.25, maxTokens = 6000, fast = false } = {}
) {
  const errors = [];

  if (process.env.OPENROUTER_API_KEY && !process.env.OPENROUTER_API_KEY.includes('your_') && Date.now() >= openRouterExhaustedUntil) {
    try {
      return await callOpenRouter(prompt, systemInstruction, { isJson, temperature, maxTokens });
    } catch (err) {
      errors.push(`OpenRouter: ${err.message}`);
    }
  }

  if (process.env.GEMINI_API_KEY && !process.env.GEMINI_API_KEY.includes('your_')) {
    try {
      return await callGemini(prompt, systemInstruction, { isJson, temperature, maxTokens, fast });
    } catch (err) {
      errors.push(`Gemini: ${err.message}`);
    }
  }

  throw new Error(`All AI providers failed (${errors.join(' | ') || 'No API keys configured'})`);
}

import crypto from 'node:crypto';
import twilio from 'twilio';

const { VoiceResponse } = twilio.twiml;

// Process-local replay guard for single-session WS token JTIs.
// For multi-instance scaling, back this with public.voice_ws_token_uses in Supabase or Redis.
const consumedTokenJtis = new Map(); // jti -> expiresAtMs

function pruneExpiredJtis() {
  const now = Date.now();
  for (const [jti, expMs] of consumedTokenJtis.entries()) {
    if (expMs <= now) consumedTokenJtis.delete(jti);
  }
}

export function maskPhoneNumber(phone = '') {
  const s = String(phone || '').trim();
  if (s.length <= 4) return '***';
  return `${s.slice(0, 3)}***${s.slice(-2)}`;
}

export function getTwilioConfigStatus() {
  const accountSid = Boolean((process.env.TWILIO_ACCOUNT_SID || '').trim());
  const authToken = Boolean((process.env.TWILIO_AUTH_TOKEN || '').trim());
  const phoneNumber = Boolean((process.env.TWILIO_PHONE_NUMBER || '').trim());
  const publicBaseUrl = Boolean((process.env.PUBLIC_BASE_URL || '').trim());
  const wsSecretConfigured = Boolean((process.env.VOICE_WS_SECRET || '').trim());
  const testMode = process.env.VOICE_TEST_MODE !== 'false';
  const allowlistConfigured = Boolean((process.env.VOICE_TEST_ALLOWLIST || '').trim());

  const missing = [];
  if (!accountSid) missing.push('TWILIO_ACCOUNT_SID');
  if (!authToken) missing.push('TWILIO_AUTH_TOKEN');
  if (!phoneNumber) missing.push('TWILIO_PHONE_NUMBER');
  if (!publicBaseUrl) missing.push('PUBLIC_BASE_URL');

  return {
    configured: missing.length === 0,
    hasAccountSid: accountSid,
    hasAuthToken: authToken,
    hasPhoneNumber: phoneNumber,
    hasPublicBaseUrl: publicBaseUrl,
    hasWsSecret: wsSecretConfigured,
    testMode,
    hasTestAllowlist: allowlistConfigured,
    missing,
  };
}

/**
 * Checks whether an outbound phone number is permitted by VOICE_TEST_ALLOWLIST.
 * Fails closed when test mode is active and no allowlist is configured.
 */
export function isPhoneAllowlisted(phoneE164, { allowlistEnv = process.env.VOICE_TEST_ALLOWLIST, testModeEnv = process.env.VOICE_TEST_MODE } = {}) {
  const testMode = testModeEnv !== 'false';
  if (!testMode) return { allowed: true, reason: 'test_mode_disabled' };

  const entries = String(allowlistEnv || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (entries.length === 0) {
    return { allowed: false, reason: 'allowlist_empty_in_test_mode' };
  }

  const normalized = String(phoneE164 || '').trim();
  if (entries.includes(normalized)) {
    return { allowed: true, reason: 'allowlisted' };
  }
  return { allowed: false, reason: 'not_in_allowlist' };
}

function getSigningSecret() {
  return (process.env.VOICE_WS_SECRET || process.env.TWILIO_AUTH_TOKEN || '').trim();
}

/**
 * Generates a short-lived, single-session HMAC-signed token bound to
 * (interviewId, callSid, exp, jti).
 */
export function buildWsToken(interviewId, { callSid = null, ttlSeconds = 300 } = {}) {
  const secret = getSigningSecret();
  if (!secret) return null;
  const payload = {
    interviewId: String(interviewId),
    callSid: callSid ? String(callSid) : null,
    exp: Math.floor(Date.now() / 1000) + Math.max(30, ttlSeconds),
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

/**
 * Verifies an opaque HMAC-signed WS session token (without requiring interviewId in the URL).
 * Returns { valid, interviewId, callSid, jti, reason }.
 */
export function verifyWsTokenOpaque(
  token,
  { expectedCallSid = null, consumeJti = true, nowSeconds = Math.floor(Date.now() / 1000) } = {}
) {
  const secret = getSigningSecret();
  if (!secret) return { valid: true, interviewId: null, callSid: null, reason: 'secret_unconfigured' };
  if (!token) return { valid: false, reason: 'missing_token' };

  const parts = String(token).split('.');
  if (parts.length !== 2) return { valid: false, reason: 'malformed_token' };
  const [encoded, sig] = parts;

  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'bad_signature' };
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, reason: 'invalid_payload' };
  }

  if (!payload || !payload.interviewId) return { valid: false, reason: 'missing_interview_id' };
  if (typeof payload.exp !== 'number' || payload.exp < nowSeconds) {
    return { valid: false, reason: 'expired' };
  }
  if (expectedCallSid && payload.callSid && payload.callSid !== String(expectedCallSid)) {
    return { valid: false, reason: 'call_sid_mismatch' };
  }

  pruneExpiredJtis();
  if (payload.jti) {
    if (consumedTokenJtis.has(payload.jti)) {
      return { valid: false, reason: 'token_replayed' };
    }
    if (consumeJti) {
      consumedTokenJtis.set(payload.jti, payload.exp * 1000);
    }
  }

  return {
    valid: true,
    interviewId: String(payload.interviewId),
    callSid: payload.callSid ? String(payload.callSid) : null,
    jti: payload.jti || null,
  };
}

/**
 * Verifies HMAC signature, expiration, exact interview/call binding, and prevents token replay.
 */
export function verifyWsToken(
  interviewId,
  token,
  { expectedCallSid = null, consumeJti = true, nowSeconds = Math.floor(Date.now() / 1000) } = {}
) {
  const secret = getSigningSecret();
  if (!secret) return true; // Only bypassed if explicitly unconfigured in local dev
  if (!token || !interviewId) return false;

  const res = verifyWsTokenOpaque(token, { expectedCallSid, consumeJti, nowSeconds });
  if (!res.valid) return false;
  return res.interviewId === String(interviewId);
}

/**
 * Generates TwiML for Twilio Conversation Relay (NOT raw Media Streams).
 * Passes ONLY a short-lived opaque sessionToken via <Parameter> — no PII, phone numbers,
 * transcripts, or LLM prompts are exposed in TwiML parameters or the WebSocket URL.
 */
export function buildConversationRelayTwiml({
  interviewId,
  callSid = null,
  publicBaseUrl,
  welcomeGreeting,
  wsPath = '/voice/relay',
}) {
  const base = String(publicBaseUrl || process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  const wsBase = base.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  const token = buildWsToken(interviewId, { callSid });
  const normalizedPath = wsPath.startsWith('/') ? wsPath : `/${wsPath}`;
  const wsUrl = `${wsBase}${normalizedPath}`;

  const vr = new VoiceResponse();
  const connect = vr.connect();
  const relay = connect.conversationRelay({
    url: wsUrl,
    applicationReconnect: 'true',
    welcomeGreeting:
      welcomeGreeting ||
      'Hello, I am an AI research interviewer calling from ConsultIt. I use live speech transcription to process our conversation during this call. Before we begin, do I have your consent to participate in this research interview?',
    interruptible: 'any',
    transcriptionProvider: 'deepgram',
  });
  if (token) {
    relay.parameter({ name: 'sessionToken', value: token });
  }

  return vr.toString();
}

export function validateTwilioWebhookSignature({ signature, url, params }) {
  const shouldValidate = process.env.TWILIO_VALIDATE_WEBHOOKS !== 'false';
  const authToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  if (!shouldValidate || !authToken) return true;
  if (!signature || !url) return false;
  return twilio.validateRequest(authToken, signature, url, params || {});
}

export function validateTwilioWsSignature({ signature, url, params = {} }) {
  return validateTwilioWebhookSignature({ signature, url, params });
}

export async function createOutboundCall({ interviewId, toPhoneNumber, twilioClientFactory }) {
  const status = getTwilioConfigStatus();
  if (!status.configured) {
    const err = new Error(`Twilio is not configured. Missing: ${status.missing.join(', ')}`);
    err.status = 503;
    err.code = 'TWILIO_NOT_CONFIGURED';
    throw err;
  }

  const baseUrl = process.env.PUBLIC_BASE_URL.trim().replace(/\/+$/, '');
  const client = twilioClientFactory
    ? twilioClientFactory()
    : twilio(process.env.TWILIO_ACCOUNT_SID.trim(), process.env.TWILIO_AUTH_TOKEN.trim());

  const call = await client.calls.create({
    to: toPhoneNumber,
    from: process.env.TWILIO_PHONE_NUMBER.trim(),
    url: `${baseUrl}/api/voice/twiml?interviewId=${encodeURIComponent(interviewId)}`,
    statusCallback: `${baseUrl}/api/voice/status?interviewId=${encodeURIComponent(interviewId)}`,
    statusCallbackEvent: ['initiated', 'ringing', 'answered', 'completed'],
    statusCallbackMethod: 'POST',
  });

  return {
    callSid: call.sid,
    status: call.status || 'initiated',
  };
}

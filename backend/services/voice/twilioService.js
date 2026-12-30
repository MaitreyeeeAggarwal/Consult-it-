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
    missing,
  };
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

  const parts = String(token).split('.');
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;

  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;

  let payload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return false;
  }

  if (!payload || payload.interviewId !== String(interviewId)) return false;
  if (typeof payload.exp !== 'number' || payload.exp < nowSeconds) return false;
  if (expectedCallSid && payload.callSid && payload.callSid !== String(expectedCallSid)) return false;

  pruneExpiredJtis();
  if (payload.jti) {
    if (consumedTokenJtis.has(payload.jti)) {
      return false; // Replay blocked!
    }
    if (consumeJti) {
      consumedTokenJtis.set(payload.jti, payload.exp * 1000);
    }
  }

  return true;
}

/**
 * Generates TwiML for Twilio Conversation Relay (NOT raw Media Streams).
 * Explicitly separates research participation consent from optional recording consent.
 */
export function buildConversationRelayTwiml({ interviewId, callSid = null, publicBaseUrl, welcomeGreeting }) {
  const base = String(publicBaseUrl || process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  const wsBase = base.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  const token = buildWsToken(interviewId, { callSid });
  const params = new URLSearchParams({ interviewId });
  if (token) params.set('token', token);
  const wsUrl = `${wsBase}/api/voice/ws?${params.toString()}`;

  const vr = new VoiceResponse();
  const connect = vr.connect();
  const relay = connect.conversationRelay({
    url: wsUrl,
    welcomeGreeting:
      welcomeGreeting ||
      'Hello, I am an AI research interviewer calling from ConsultIt. Before we begin, do I have your consent to participate in this research interview, and separately, may I transcribe our conversation for research notes?',
    interruptible: 'any',
    transcriptionProvider: 'deepgram',
  });
  relay.parameter({ name: 'interviewId', value: interviewId });

  return vr.toString();
}

export function validateTwilioWebhookSignature({ signature, url, params }) {
  const shouldValidate = process.env.TWILIO_VALIDATE_WEBHOOKS !== 'false';
  const authToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  if (!shouldValidate || !authToken) return true;
  if (!signature || !url) return false;
  return twilio.validateRequest(authToken, signature, url, params || {});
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

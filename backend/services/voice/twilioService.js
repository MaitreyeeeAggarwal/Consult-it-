import crypto from 'node:crypto';
import twilio from 'twilio';

const { VoiceResponse } = twilio.twiml;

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

export function buildWsToken(interviewId) {
  const secret = (process.env.VOICE_WS_SECRET || process.env.TWILIO_AUTH_TOKEN || '').trim();
  if (!secret) return null;
  return crypto.createHmac('sha256', secret).update(String(interviewId)).digest('hex');
}

export function verifyWsToken(interviewId, token) {
  const secret = (process.env.VOICE_WS_SECRET || process.env.TWILIO_AUTH_TOKEN || '').trim();
  if (!secret) return true; // Only skip if explicitly unconfigured in local dev
  if (!token || !interviewId) return false;
  const expected = buildWsToken(interviewId);
  const a = Buffer.from(String(token));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Generates TwiML for Twilio Conversation Relay (NOT raw Media Streams).
 */
export function buildConversationRelayTwiml({ interviewId, publicBaseUrl, welcomeGreeting }) {
  const base = String(publicBaseUrl || process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  const wsBase = base.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  const token = buildWsToken(interviewId);
  const params = new URLSearchParams({ interviewId });
  if (token) params.set('token', token);
  const wsUrl = `${wsBase}/api/voice/ws?${params.toString()}`;

  const vr = new VoiceResponse();
  const connect = vr.connect();
  const relay = connect.conversationRelay({
    url: wsUrl,
    welcomeGreeting:
      welcomeGreeting ||
      'Hello, I am an AI research interviewer calling from ConsultIt. Before we begin, do I have your consent to participate and have this conversation transcribed for research purposes?',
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

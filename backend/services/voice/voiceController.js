import { PersistenceError } from '../../repositories/persistenceUtils.js';
import { StartCallRequestSchema, CallStatusCallbackSchema } from './voiceSchemas.js';
import {
  getTwilioConfigStatus,
  buildConversationRelayTwiml,
  validateTwilioWebhookSignature,
} from './twilioService.js';
import { interviewSessionService } from './interviewSessionService.js';
import { callStatusService } from './callStatusService.js';

function sendError(res, err, fallbackMsg) {
  if (err instanceof PersistenceError) {
    return res.status(err.status || 503).json(err.toJSON());
  }
  return res.status(err.status || 400).json({
    error: err.message || fallbackMsg,
    code: err.code || undefined,
  });
}

export function getVoiceHealth(_req, res) {
  res.json({
    twilio: getTwilioConfigStatus(),
    timestamp: new Date().toISOString(),
  });
}

export async function initiateVoiceCall(req, res) {
  const parsed = StartCallRequestSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid call request.',
      issues: parsed.error.issues,
    });
  }

  try {
    const result = await interviewSessionService.startConsentedInterviewCall({
      ...parsed.data,
      ownerUserId: req.user?.id || null,
    });
    res.status(result.duplicate ? 200 : 201).json(result);
  } catch (err) {
    sendError(res, err, 'Failed to initiate interview call.');
  }
}

export function handleTwimlWebhook(req, res) {
  const interviewId = req.query.interviewId || req.body?.interviewId;
  if (!interviewId) {
    return res.status(400).type('text/plain').send('Missing interviewId');
  }

  const fullUrl = `${req.protocol}://${req.get('host')}${req.originalUrl}`;
  const valid = validateTwilioWebhookSignature({
    signature: req.get('X-Twilio-Signature'),
    url: process.env.PUBLIC_BASE_URL
      ? `${process.env.PUBLIC_BASE_URL.replace(/\/+$/, '')}${req.originalUrl}`
      : fullUrl,
    params: req.body,
  });

  if (!valid) {
    return res.status(403).type('text/plain').send('Invalid Twilio signature');
  }

  const twiml = buildConversationRelayTwiml({
    interviewId: String(interviewId),
    callSid: req.body?.CallSid || null,
  });
  res.status(200).type('text/xml').send(twiml);
}

export async function handleStatusCallbackWebhook(req, res) {
  const parsed = CallStatusCallbackSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid status callback payload.' });
  }

  const valid = validateTwilioWebhookSignature({
    signature: req.get('X-Twilio-Signature'),
    url: process.env.PUBLIC_BASE_URL
      ? `${process.env.PUBLIC_BASE_URL.replace(/\/+$/, '')}${req.originalUrl}`
      : `${req.protocol}://${req.get('host')}${req.originalUrl}`,
    params: req.body,
  });

  if (!valid) {
    return res.status(403).json({ error: 'Invalid Twilio signature' });
  }

  try {
    const result = await callStatusService.handleStatusCallback({
      callSid: parsed.data.CallSid,
      callStatus: parsed.data.CallStatus,
      sequenceNumber: parsed.data.SequenceNumber,
      callDuration: parsed.data.CallDuration,
      interviewId: req.query.interviewId ? String(req.query.interviewId) : undefined,
      payload: req.body,
    });
    res.status(200).json(result);
  } catch (err) {
    sendError(res, err, 'Failed to process status callback.');
  }
}

export async function getInterviewSession(req, res) {
  try {
    const session = await interviewSessionService.loadSessionWithTranscript(req.params.id);
    if (!session) return res.status(404).json({ error: 'Interview session not found.' });
    res.json(session);
  } catch (err) {
    sendError(res, err, 'Failed to retrieve interview session.');
  }
}

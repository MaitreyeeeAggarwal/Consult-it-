import express from 'express';
import {
  getVoiceHealth,
  initiateVoiceCall,
  handleTwimlWebhook,
  handleStatusCallbackWebhook,
  getInterviewSession,
} from '../services/voice/voiceController.js';

const router = express.Router();
const urlencoded = express.urlencoded({ extended: false });

// GET /api/voice/health — Check Twilio env readiness (booleans only, no secrets)
router.get('/voice/health', getVoiceHealth);

// POST /api/voice/calls — Start single consented pilot call (persists session BEFORE calling)
router.post('/voice/calls', initiateVoiceCall);

// POST /api/voice/twiml — Returns ConversationRelay TwiML for Twilio
router.post('/voice/twiml', urlencoded, handleTwimlWebhook);

// POST /api/voice/status — Idempotent Twilio call status callback
router.post('/voice/status', urlencoded, handleStatusCallbackWebhook);

// GET /api/voice/interviews/:id — Retrieve session, status, consent, transcript & evidence
router.get('/voice/interviews/:id', getInterviewSession);

export default router;

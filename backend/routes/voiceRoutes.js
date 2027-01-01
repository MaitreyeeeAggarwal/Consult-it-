import express from 'express';
import {
  getVoiceHealth,
  initiateVoiceCall,
  handleTwimlWebhook,
  handleStatusCallbackWebhook,
  getInterviewSession,
} from '../services/voice/voiceController.js';
import { requireAuth } from '../middleware/authMiddleware.js';

const router = express.Router();
const urlencoded = express.urlencoded({ extended: false });

// GET /api/voice/health — Check Twilio env readiness (booleans only, no secrets)
router.get('/voice/health', getVoiceHealth);

// POST /api/voice/calls — Start single consented pilot call (auth required; persists session BEFORE calling)
router.post('/voice/calls', requireAuth, initiateVoiceCall);

// POST /api/voice/twiml — Returns ConversationRelay TwiML for Twilio (X-Twilio-Signature verified)
router.post('/voice/twiml', urlencoded, handleTwimlWebhook);

// POST /api/voice/status — Idempotent Twilio call status callback (X-Twilio-Signature verified)
router.post('/voice/status', urlencoded, handleStatusCallbackWebhook);

// GET /api/voice/interviews/:id — Retrieve session, status, consent, transcript & evidence (auth required)
router.get('/voice/interviews/:id', requireAuth, getInterviewSession);

export default router;

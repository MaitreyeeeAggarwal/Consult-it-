import express from 'express';
import { recruitmentService } from '../services/recruitment/recruitmentService.js';
import { PersistenceError } from '../repositories/persistenceUtils.js';
import { requireAuth } from '../middleware/authMiddleware.js';

const router = express.Router();

function sendError(res, err, fallbackMsg) {
  if (err instanceof PersistenceError) {
    return res.status(err.status || 503).json(err.toJSON());
  }
  return res.status(err.status || 400).json({
    error: err.message || fallbackMsg,
    issues: err.issues || undefined,
  });
}

// --- PUBLIC PARTICIPANT OPT-IN ROUTES (opaque shareToken, NO auth required, NO internal PII exposed) ---

// GET /api/recruit/:shareToken — Load public recruitment brief & screening questions
router.get('/recruit/:shareToken', async (req, res) => {
  try {
    const brief = await recruitmentService.getPublicBriefByToken(req.params.shareToken);
    res.json(brief);
  } catch (err) {
    sendError(res, err, 'Failed to load recruitment page.');
  }
});

// POST /api/recruit/:shareToken/submit — Submit screening answers, separate consents & call preference
router.post('/recruit/:shareToken/submit', async (req, res) => {
  try {
    const result = await recruitmentService.submitPublicOptIn(req.params.shareToken, req.body || {});
    res.status(201).json(result);
  } catch (err) {
    sendError(res, err, 'Failed to submit recruitment response.');
  }
});

// --- AUTHENTICATED CONSULTANT RECRUITMENT DASHBOARD ROUTES ---

// POST /api/campaigns/:id/recruitment/brief — Generate or update recruitment brief & shareable link
router.post('/campaigns/:id/recruitment/brief', requireAuth, async (req, res) => {
  try {
    const brief = await recruitmentService.generateOrGetBrief(req.params.id, {
      regenerate: Boolean(req.body?.regenerate),
      overrides: req.body?.overrides || {},
    });
    res.status(200).json(brief);
  } catch (err) {
    sendError(res, err, 'Failed to generate recruitment brief.');
  }
});

// GET /api/campaigns/:id/recruitment/dashboard — Funnel counts, quotas & participant database
router.get('/campaigns/:id/recruitment/dashboard', requireAuth, async (req, res) => {
  try {
    const dashboard = await recruitmentService.getRecruitmentDashboard(req.params.id);
    res.json(dashboard);
  } catch (err) {
    sendError(res, err, 'Failed to load recruitment dashboard.');
  }
});

// POST /api/campaigns/:id/recruitment/participants — Add participant manually (referral / outreach)
router.post('/campaigns/:id/recruitment/participants', requireAuth, async (req, res) => {
  try {
    const participant = await recruitmentService.addManualParticipant(req.params.id, req.body || {});
    res.status(201).json(participant);
  } catch (err) {
    sendError(res, err, 'Failed to add participant.');
  }
});

// PATCH /api/campaigns/:id/recruitment/participants/:participantId — Screen, approve, reject, schedule
router.patch('/campaigns/:id/recruitment/participants/:participantId', requireAuth, async (req, res) => {
  try {
    const updated = await recruitmentService.updateParticipant(
      req.params.id,
      req.params.participantId,
      req.body || {}
    );
    res.json(updated);
  } catch (err) {
    sendError(res, err, 'Failed to update participant.');
  }
});

export default router;

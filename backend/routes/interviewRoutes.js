import express from 'express';
import {
  getInterviewPlan,
  updateInterviewPlan,
  approveInterviewPlan,
} from '../services/interviewDesigner/interviewDesignerService.js';
import { PersistenceError } from '../repositories/persistenceUtils.js';
import { requireAuth } from '../middleware/authMiddleware.js';

const router = express.Router();

// All Interview Plan routes require a verified Supabase Auth identity.
router.use('/interview-plans', requireAuth);

function sendError(res, err, fallbackMsg) {
  if (err instanceof PersistenceError) {
    return res.status(err.status || 503).json(err.toJSON());
  }
  return res.status(err.status || 400).json({ error: err.message || fallbackMsg });
}

// GET /api/interview-plans/:id — Retrieve an interview plan
router.get('/interview-plans/:id', async (req, res) => {
  try {
    const plan = await getInterviewPlan(req.params.id);
    if (!plan) return res.status(404).json({ error: 'Interview plan not found.' });
    res.json(plan);
  } catch (err) {
    sendError(res, err, 'Failed to retrieve interview plan.');
  }
});

// PATCH /api/interview-plans/:id — Edit draft (editing an approved plan forks a new draft version)
router.patch('/interview-plans/:id', async (req, res) => {
  try {
    const updated = await updateInterviewPlan(req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ error: 'Interview plan not found.' });
    res.json(updated);
  } catch (err) {
    sendError(res, err, 'Invalid interview plan update.');
  }
});

// POST /api/interview-plans/:id/approve — Freeze, approve & persist plan for Campaign Manager
router.post('/interview-plans/:id/approve', async (req, res) => {
  try {
    const approved = await approveInterviewPlan(req.params.id);
    if (!approved) return res.status(404).json({ error: 'Interview plan not found.' });
    res.json(approved);
  } catch (err) {
    sendError(res, err, 'Failed to approve interview plan.');
  }
});

export default router;

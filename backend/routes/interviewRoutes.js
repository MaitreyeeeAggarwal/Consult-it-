import express from 'express';
import {
  getInterviewPlan,
  updateInterviewPlan,
  approveInterviewPlan,
} from '../services/interviewDesigner/interviewDesignerService.js';

const router = express.Router();

// GET /api/interview-plans/:id — Retrieve an interview plan
router.get('/interview-plans/:id', (req, res) => {
  const plan = getInterviewPlan(req.params.id);
  if (!plan) return res.status(404).json({ error: 'Interview plan not found.' });
  res.json(plan);
});

// PATCH /api/interview-plans/:id — Edit draft (editing an approved plan forks a new draft version)
router.patch('/interview-plans/:id', (req, res) => {
  try {
    const updated = updateInterviewPlan(req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ error: 'Interview plan not found.' });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Invalid interview plan update.' });
  }
});

// POST /api/interview-plans/:id/approve — Freeze & approve plan for Campaign Manager
router.post('/interview-plans/:id/approve', (req, res) => {
  try {
    const approved = approveInterviewPlan(req.params.id);
    if (!approved) return res.status(404).json({ error: 'Interview plan not found.' });
    res.json(approved);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Failed to approve interview plan.' });
  }
});

export default router;

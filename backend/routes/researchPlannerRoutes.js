import express from 'express';
import {
  createResearchPlan,
  getResearchPlan,
  listResearchPlans,
  updateResearchPlan,
} from '../services/researchPlanner/researchPlannerService.js';
import {
  generateInterviewPlan,
  listInterviewPlansForResearchPlan,
} from '../services/interviewDesigner/interviewDesignerService.js';
import { PersistenceError } from '../repositories/persistenceUtils.js';
import { requireAuth } from '../middleware/authMiddleware.js';

const router = express.Router();

// All Research Planner routes require a verified Supabase Auth identity.
router.use('/research-plans', requireAuth);

function sendError(res, err, fallbackMsg) {
  if (err instanceof PersistenceError) {
    return res.status(err.status || 503).json(err.toJSON());
  }
  return res.status(err.status || 500).json({ error: err.message || fallbackMsg });
}

// POST /api/research-plans — Create & persist a Research Blueprint
router.post('/research-plans', async (req, res) => {
  try {
    const {
      projectId,
      objective,
      decisionToInform,
      targetAudience,
      geography,
      researchMode,
      constraints,
      dossier,
      existingHypotheses,
    } = req.body || {};

    if (!objective || !String(objective).trim()) {
      return res.status(400).json({ error: 'Research objective is required.' });
    }

    const blueprint = await createResearchPlan({
      projectId,
      objective,
      decisionToInform,
      targetAudience,
      geography,
      researchMode,
      constraints,
      dossier,
      existingHypotheses,
    });

    res.status(201).json(blueprint);
  } catch (err) {
    console.error('[ResearchPlannerRoutes] POST /research-plans failed:', err);
    sendError(res, err, 'Failed to create research plan.');
  }
});

// GET /api/research-plans — List persisted plans
router.get('/research-plans', async (_req, res) => {
  try {
    res.json(await listResearchPlans());
  } catch (err) {
    sendError(res, err, 'Failed to list research plans.');
  }
});

// GET /api/research-plans/:id — Retrieve a blueprint and its interview plans
router.get('/research-plans/:id', async (req, res) => {
  try {
    const plan = await getResearchPlan(req.params.id);
    if (!plan) return res.status(404).json({ error: 'Research plan not found.' });
    const interviewPlans = await listInterviewPlansForResearchPlan(plan.planId);
    res.json({ ...plan, interviewPlans });
  } catch (err) {
    sendError(res, err, 'Failed to retrieve research plan.');
  }
});

// PATCH /api/research-plans/:id — Edit hypotheses, gaps, or objectives
router.patch('/research-plans/:id', async (req, res) => {
  try {
    const updated = await updateResearchPlan(req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ error: 'Research plan not found.' });
    res.json(updated);
  } catch (err) {
    sendError(res, err, 'Invalid research plan update.');
  }
});

// POST /api/research-plans/:id/generate-interview — Generate & persist a draft InterviewPlan
router.post('/research-plans/:id/generate-interview', async (req, res) => {
  try {
    const { researchMode, durationMinutes, maxQuestions } = req.body || {};
    const interviewPlan = await generateInterviewPlan({
      researchPlanId: req.params.id,
      researchMode,
      durationMinutes,
      maxQuestions,
    });
    res.status(201).json(interviewPlan);
  } catch (err) {
    console.error('[ResearchPlannerRoutes] generate-interview failed:', err);
    sendError(res, err, 'Failed to generate interview plan.');
  }
});

export default router;

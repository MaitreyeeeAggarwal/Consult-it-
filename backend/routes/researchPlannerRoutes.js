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

const router = express.Router();

// POST /api/research-plans — Create a Research Blueprint from objective + secondary dossier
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
    res.status(err.status || 500).json({ error: err.message || 'Failed to create research plan.' });
  }
});

// GET /api/research-plans — List created plans
router.get('/research-plans', (_req, res) => {
  res.json(listResearchPlans());
});

// GET /api/research-plans/:id — Retrieve a blueprint and its interview plans
router.get('/research-plans/:id', (req, res) => {
  const plan = getResearchPlan(req.params.id);
  if (!plan) return res.status(404).json({ error: 'Research plan not found.' });
  const interviewPlans = listInterviewPlansForResearchPlan(plan.planId);
  res.json({ ...plan, interviewPlans });
});

// PATCH /api/research-plans/:id — Edit hypotheses, gaps, or objectives
router.patch('/research-plans/:id', (req, res) => {
  try {
    const updated = updateResearchPlan(req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ error: 'Research plan not found.' });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Invalid research plan update.' });
  }
});

// POST /api/research-plans/:id/generate-interview — Generate a draft InterviewPlan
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
    res.status(err.status || 500).json({ error: err.message || 'Failed to generate interview plan.' });
  }
});

export default router;

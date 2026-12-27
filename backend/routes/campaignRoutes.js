import express from 'express';
import { createCampaign, getCampaign, listCampaigns } from '../services/campaign/campaignService.js';

const router = express.Router();

// POST /api/campaigns — Create pilot campaign from an APPROVED interview plan (never auto-calls)
router.post('/campaigns', (req, res) => {
  try {
    const campaign = createCampaign(req.body || {});
    res.status(201).json(campaign);
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || 'Failed to create campaign.' });
  }
});

// GET /api/campaigns — List campaigns
router.get('/campaigns', (_req, res) => {
  res.json(listCampaigns());
});

// GET /api/campaigns/:id — Retrieve single campaign
router.get('/campaigns/:id', (req, res) => {
  const campaign = getCampaign(req.params.id);
  if (!campaign) return res.status(404).json({ error: 'Campaign not found.' });
  res.json(campaign);
});

export default router;

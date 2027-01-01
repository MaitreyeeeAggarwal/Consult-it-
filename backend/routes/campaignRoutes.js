import express from 'express';
import {
  createCampaign,
  getCampaign,
  listCampaigns,
  addCampaignParticipant,
  listCampaignParticipants,
} from '../services/campaign/campaignService.js';
import { PersistenceError } from '../repositories/persistenceUtils.js';
import { requireAuth } from '../middleware/authMiddleware.js';

const router = express.Router();

// All Campaign routes require a verified Supabase Auth identity.
router.use('/campaigns', requireAuth);

function sendError(res, err, fallbackMsg) {
  if (err instanceof PersistenceError) {
    return res.status(err.status || 503).json(err.toJSON());
  }
  return res.status(err.status || 400).json({ error: err.message || fallbackMsg });
}

// POST /api/campaigns — Create & persist pilot campaign from an APPROVED interview plan
router.post('/campaigns', async (req, res) => {
  try {
    const campaign = await createCampaign(req.body || {});
    res.status(201).json(campaign);
  } catch (err) {
    sendError(res, err, 'Failed to create campaign.');
  }
});

// GET /api/campaigns — List persisted campaigns
router.get('/campaigns', async (_req, res) => {
  try {
    res.json(await listCampaigns());
  } catch (err) {
    sendError(res, err, 'Failed to list campaigns.');
  }
});

// GET /api/campaigns/:id — Retrieve single persisted campaign
router.get('/campaigns/:id', async (req, res) => {
  try {
    const campaign = await getCampaign(req.params.id);
    if (!campaign) return res.status(404).json({ error: 'Campaign not found.' });
    res.json(campaign);
  } catch (err) {
    sendError(res, err, 'Failed to retrieve campaign.');
  }
});

// POST /api/campaigns/:id/participants — Add a manually recruited pilot participant
router.post('/campaigns/:id/participants', async (req, res) => {
  try {
    const participant = await addCampaignParticipant({
      campaignId: req.params.id,
      ...(req.body || {}),
    });
    res.status(201).json({ ...participant, persistence_status: 'SAVED' });
  } catch (err) {
    sendError(res, err, 'Failed to add participant.');
  }
});

// GET /api/campaigns/:id/participants — List participants for a campaign
router.get('/campaigns/:id/participants', async (req, res) => {
  try {
    res.json(await listCampaignParticipants(req.params.id));
  } catch (err) {
    sendError(res, err, 'Failed to list participants.');
  }
});

export default router;

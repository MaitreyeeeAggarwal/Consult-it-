import express from 'express';
import { requireAuth } from '../middleware/authMiddleware.js';
import { PersistenceError } from '../repositories/persistenceUtils.js';
import {
  researchJobRepository,
  TERMINAL_JOB_STATUSES,
} from '../repositories/researchJobRepository.js';
import { researchJobWorker } from '../services/researchJobWorker.js';

const router = express.Router();

function sendError(res, err, fallbackMsg) {
  if (err instanceof PersistenceError) {
    return res.status(err.status || 503).json(err.toJSON());
  }
  return res.status(err.status || 500).json({ error: err.message || fallbackMsg });
}

// All Research Job routes require a verified Supabase Auth identity.
router.use('/jobs', requireAuth);

// POST /api/jobs/reports — Enqueue a durable async report generation job
router.post('/jobs/reports', async (req, res) => {
  try {
    const job = await researchJobWorker.enqueueReportJob({
      userId: req.user.id,
      inputPayload: req.body || {},
    });
    res.status(202).json({
      jobId: job.jobId,
      status: job.status,
      stage: job.stage,
      progress: job.progress,
      createdAt: job.createdAt,
    });
  } catch (err) {
    sendError(res, err, 'Failed to enqueue research job.');
  }
});

// GET /api/jobs/reports — List caller's own research jobs
router.get('/jobs/reports', async (req, res) => {
  try {
    const jobs = await researchJobRepository.listForUser(req.user.id);
    res.json(jobs);
  } catch (err) {
    sendError(res, err, 'Failed to list research jobs.');
  }
});

// GET /api/jobs/reports/:jobId — Poll job status, events, and linked report (ownership enforced)
router.get('/jobs/reports/:jobId', async (req, res) => {
  try {
    const job = await researchJobRepository.findByIdForUser(req.params.jobId, req.user.id);
    if (!job) {
      return res.status(404).json({ error: 'Research job not found.' });
    }
    let report = null;
    if (job.status === 'COMPLETED' && job.reportId) {
      report = await researchJobRepository.findReportByIdForUser(job.reportId, req.user.id);
    }
    res.json({ ...job, report });
  } catch (err) {
    sendError(res, err, 'Failed to fetch research job.');
  }
});

// GET /api/jobs/reports/:jobId/stream — Reconnect-safe SSE stream replaying persisted events
router.get('/jobs/reports/:jobId/stream', async (req, res) => {
  let job;
  try {
    job = await researchJobRepository.findByIdForUser(req.params.jobId, req.user.id);
  } catch (err) {
    return sendError(res, err, 'Failed to fetch research job.');
  }
  if (!job) {
    return res.status(404).json({ error: 'Research job not found.' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let sentCount = 0;
  const writeSnapshot = (snapshot) => {
    if (res.writableEnded) return;
    const evts = snapshot.events || [];
    while (sentCount < evts.length) {
      res.write(`event: progress\ndata: ${JSON.stringify(evts[sentCount])}\n\n`);
      sentCount += 1;
    }
    if (TERMINAL_JOB_STATUSES.has(snapshot.status)) {
      res.write(`event: ${snapshot.status.toLowerCase()}\ndata: ${JSON.stringify(snapshot)}\n\n`);
      res.end();
    }
  };

  writeSnapshot(job);
  if (TERMINAL_JOB_STATUSES.has(job.status)) return;

  const unsubscribe = researchJobWorker.subscribe(job.jobId, writeSnapshot);
  const heartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(': heartbeat\n\n');
  }, 12000);

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
});

// POST /api/jobs/reports/:jobId/cancel — Cancel caller's job
router.post('/jobs/reports/:jobId/cancel', async (req, res) => {
  try {
    const cancelled = await researchJobRepository.cancelForUser(req.params.jobId, req.user.id);
    if (!cancelled) {
      return res.status(404).json({ error: 'Research job not found.' });
    }
    res.json(cancelled);
  } catch (err) {
    sendError(res, err, 'Failed to cancel research job.');
  }
});

export default router;

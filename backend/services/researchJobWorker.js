import crypto from 'node:crypto';
import EventEmitter from 'node:events';
import { orchestrateAgents as defaultOrchestrateAgents } from './agentEngine.js';
import {
  researchJobRepository as defaultJobRepo,
  TERMINAL_JOB_STATUSES,
} from '../repositories/researchJobRepository.js';

function makeJobId() {
  return `job_${crypto.randomBytes(6).toString('hex')}`;
}

function resolveEffectiveGeo(geography, city) {
  const cleanCity = String(city || '').trim();
  const cleanGeo = String(geography || 'Global Markets').trim();
  if (!cleanCity) return cleanGeo;
  if (cleanGeo.toLowerCase() === 'global markets') return cleanCity;
  return `${cleanCity}, ${cleanGeo}`;
}

/**
 * Supabase-backed asynchronous Research Job Worker.
 * Decouples report generation from the HTTP/SSE connection so browser disconnects
 * or Render restarts never silently lose in-flight work.
 */
export function createResearchJobWorker({
  jobRepo = defaultJobRepo,
  orchestrate = defaultOrchestrateAgents,
} = {}) {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(50);

  let active = false;
  const localQueue = [];

  function emitUpdate(job) {
    emitter.emit(`job:${job.jobId}`, job);
  }

  async function enqueueReportJob({ userId, inputPayload }) {
    if (!userId) {
      const err = new Error('Verified user identity is required to enqueue a research job.');
      err.status = 401;
      throw err;
    }
    if (!inputPayload?.company || !String(inputPayload.company).trim()) {
      const err = new Error('Company name is required.');
      err.status = 400;
      throw err;
    }

    const job = await jobRepo.create({
      jobId: makeJobId(),
      userId,
      inputPayload: {
        ...inputPayload,
        company: String(inputPayload.company).trim(),
      },
    });

    emitUpdate(job);
    localQueue.push({ jobId: job.jobId, userId });
    setImmediate(() => {
      void drainQueue();
    });

    return job;
  }

  async function processSingleJob(jobId, userId) {
    const initial = await jobRepo.findByIdForUser(jobId, userId);
    if (!initial || TERMINAL_JOB_STATUSES.has(initial.status)) return;

    const nowIso = new Date().toISOString();
    let events = [
      ...initial.events,
      { timestamp: nowIso, stage: 'Starting', progress: 2, log: 'Background worker claimed job.' },
    ];

    let current = await jobRepo.updateInternal(jobId, {
      status: 'RUNNING',
      stage: 'Starting',
      progress: 2,
      startedAt: initial.startedAt || nowIso,
      events,
    });
    emitUpdate(current);

    const payload = initial.inputPayload || {};
    const effectiveGeo = resolveEffectiveGeo(payload.geography, payload.city);
    let lastPersistChain = Promise.resolve();

    const onProgress = (progressEvent = {}) => {
      const evt = {
        timestamp: new Date().toISOString(),
        stage: progressEvent.stage || 'Working',
        progress: typeof progressEvent.progress === 'number' ? progressEvent.progress : current.progress,
        log: progressEvent.log || '',
        sourcesCount: progressEvent.sourcesCount,
        secMatched: progressEvent.secMatched,
      };
      events = [...events, evt];

      // Persist asynchronously in order without blocking pipeline execution
      lastPersistChain = lastPersistChain
        .then(async () => {
          const fresh = await jobRepo.findByIdForUser(jobId, userId);
          if (!fresh || fresh.status === 'CANCELLED') return;
          current = await jobRepo.updateInternal(jobId, {
            stage: evt.stage,
            progress: evt.progress,
            events,
          });
          emitUpdate(current);
        })
        .catch((err) => {
          console.error(`[ResearchJobWorker] Progress persist failed for ${jobId}:`, err.message);
        });
    };

    try {
      const reportJSON = await orchestrate(
        payload.company,
        payload.type || 'Entire Report',
        effectiveGeo,
        payload.depth || 'detailed',
        onProgress,
        {
          website: payload.website || '',
          description: payload.description || '',
          knownCompetitors: payload.knownCompetitors || payload.competitors || '',
        }
      );

      await lastPersistChain;

      // Respect mid-flight cancellation before marking COMPLETED
      const beforeFinish = await jobRepo.findByIdForUser(jobId, userId);
      if (beforeFinish?.status === 'CANCELLED') {
        emitUpdate(beforeFinish);
        return;
      }

      const finalReportJSON = reportJSON?.sections ? reportJSON : { sections: reportJSON };
      const enrichedReport = {
        ...finalReportJSON,
        persistence_status: 'SAVED',
        meta: {
          ...(finalReportJSON.meta || {}),
          company: finalReportJSON.meta?.company || payload.company,
          type: finalReportJSON.meta?.type || payload.type || 'Entire Report',
          geography: finalReportJSON.meta?.geography || effectiveGeo,
          depth: finalReportJSON.meta?.depth || payload.depth || 'detailed',
          persistence_status: 'SAVED',
        },
      };

      const reportId = await jobRepo.saveCompletedReport({
        userId,
        company: payload.company,
        reportType: payload.type || 'Entire Report',
        content: enrichedReport,
      });

      const doneIso = new Date().toISOString();
      events = [
        ...events,
        { timestamp: doneIso, stage: 'Completed', progress: 100, log: 'Report generated and saved durably.' },
      ];

      const completed = await jobRepo.updateInternal(jobId, {
        status: 'COMPLETED',
        stage: 'Completed',
        progress: 100,
        reportId,
        events,
        completedAt: doneIso,
      });
      emitUpdate(completed);
    } catch (err) {
      await lastPersistChain;
      const failIso = new Date().toISOString();
      const errorCode = err?.code || err?.kind || 'PIPELINE_ERROR';
      const errorMessage = err?.message || 'Research pipeline failed.';
      events = [
        ...events,
        { timestamp: failIso, stage: 'Failed', progress: current.progress, log: `Job failed: ${errorMessage}` },
      ];

      const failed = await jobRepo.updateInternal(jobId, {
        status: 'FAILED',
        stage: 'Failed',
        errorCode,
        errorMessage,
        events,
        completedAt: failIso,
      });
      emitUpdate(failed);
    }
  }

  async function drainQueue() {
    if (active) return;
    active = true;
    try {
      while (localQueue.length > 0) {
        const next = localQueue.shift();
        await processSingleJob(next.jobId, next.userId);
      }
    } finally {
      active = false;
    }
  }

  /**
   * Startup recovery for orphaned RUNNING jobs (e.g. after a Render restart).
   * Re-queues jobs with remaining retry budget; otherwise marks FAILED honestly.
   */
  async function recoverStaleJobs() {
    try {
      const running = await jobRepo.listByStatus('RUNNING', 20);
      for (const job of running) {
        const nowIso = new Date().toISOString();
        if (job.retryCount < job.maxRetries) {
          const events = [
            ...job.events,
            {
              timestamp: nowIso,
              stage: 'Re-queued',
              progress: 0,
              log: `Server restarted while job was running; retrying (${job.retryCount + 1}/${job.maxRetries}).`,
            },
          ];
          await jobRepo.updateInternal(job.jobId, {
            status: 'QUEUED',
            stage: 'Re-queued',
            progress: 0,
            retryCount: job.retryCount + 1,
            events,
          });
          localQueue.push({ jobId: job.jobId, userId: job.userId });
        } else {
          const events = [
            ...job.events,
            {
              timestamp: nowIso,
              stage: 'Failed',
              progress: job.progress,
              log: 'Server restarted and job exceeded retry budget.',
            },
          ];
          await jobRepo.updateInternal(job.jobId, {
            status: 'FAILED',
            stage: 'Failed',
            errorCode: 'WORKER_RESTART_EXHAUSTED',
            errorMessage: 'Job interrupted by server restart after exhausting retries.',
            events,
            completedAt: nowIso,
          });
        }
      }

      const queued = await jobRepo.listByStatus('QUEUED', 20);
      for (const job of queued) {
        if (!localQueue.some((q) => q.jobId === job.jobId)) {
          localQueue.push({ jobId: job.jobId, userId: job.userId });
        }
      }

      if (localQueue.length > 0) {
        setImmediate(() => {
          void drainQueue();
        });
      }
      return { recoveredRunning: running.length, queuedTotal: localQueue.length };
    } catch (err) {
      console.warn('[ResearchJobWorker] Startup recovery skipped:', err.message);
      return { recoveredRunning: 0, queuedTotal: 0, error: err.message };
    }
  }

  return {
    enqueueReportJob,
    recoverStaleJobs,
    subscribe(jobId, handler) {
      const channel = `job:${jobId}`;
      emitter.on(channel, handler);
      return () => emitter.off(channel, handler);
    },
  };
}

export const researchJobWorker = createResearchJobWorker();

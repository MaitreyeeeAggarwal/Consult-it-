import { supabase as defaultSupabase, isSupabaseConfigured as defaultConfigured } from '../config/db.js';
import { runDbQuery } from './persistenceUtils.js';

export const TERMINAL_JOB_STATUSES = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);

function normalizeJob(row) {
  if (!row) return null;
  return {
    jobId: row.job_id,
    userId: row.user_id,
    status: row.status,
    stage: row.stage || 'Queued',
    progress: Number(row.progress) || 0,
    inputPayload: row.input_payload || {},
    events: Array.isArray(row.events) ? row.events : [],
    reportId: row.report_id || null,
    errorCode: row.error_code || null,
    errorMessage: row.error_message || null,
    retryCount: Number(row.retry_count) || 0,
    maxRetries: Number(row.max_retries) || 1,
    startedAt: row.started_at || null,
    completedAt: row.completed_at || null,
    workerId: row.worker_id || null,
    leaseExpiresAt: row.lease_expires_at || null,
    heartbeatAt: row.heartbeat_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Ownership-enforced repository for durable async research jobs.
 * Because the backend uses SUPABASE_SERVICE_ROLE_KEY (which bypasses RLS),
 * every user-facing method requires and filters by userId explicitly.
 */
export function createResearchJobRepository({
  db = defaultSupabase,
  configured = defaultConfigured,
} = {}) {
  async function create({ jobId, userId, inputPayload, maxRetries = 1 }) {
    if (!userId) throw new Error('userId is required to create a research job.');
    const now = new Date().toISOString();
    const { data } = await runDbQuery(
      'Create research job',
      () =>
        db
          .from('research_jobs')
          .insert([
            {
              job_id: jobId,
              user_id: userId,
              status: 'QUEUED',
              stage: 'Queued',
              progress: 0,
              input_payload: inputPayload || {},
              events: [
                {
                  timestamp: now,
                  stage: 'Queued',
                  progress: 0,
                  log: 'Research job queued.',
                },
              ],
              retry_count: 0,
              max_retries: maxRetries,
              created_at: now,
              updated_at: now,
            },
          ])
          .select()
          .single(),
      { configured }
    );
    return normalizeJob(data);
  }

  /**
   * Ownership-enforced lookup: returns null if job does not exist OR belongs to another user.
   */
  async function findByIdForUser(jobId, userId) {
    if (!userId) return null;
    const { data } = await runDbQuery(
      'Fetch research job',
      () =>
        db
          .from('research_jobs')
          .select('*')
          .eq('job_id', jobId)
          .eq('user_id', userId)
          .maybeSingle(),
      { configured }
    );
    return normalizeJob(data);
  }

  async function listForUser(userId, limit = 25) {
    if (!userId) return [];
    const { data } = await runDbQuery(
      'List research jobs',
      () =>
        db
          .from('research_jobs')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(limit),
      { configured }
    );
    return (data || []).map(normalizeJob);
  }

  async function listByStatus(status, limit = 10) {
    const { data } = await runDbQuery(
      'List research jobs by status',
      () =>
        db
          .from('research_jobs')
          .select('*')
          .eq('status', status)
          .order('created_at', { ascending: true })
          .limit(limit),
      { configured }
    );
    return (data || []).map(normalizeJob);
  }

  async function updateInternal(jobId, patch) {
    const dbPatch = {
      updated_at: new Date().toISOString(),
    };
    if (patch.status !== undefined) dbPatch.status = patch.status;
    if (patch.stage !== undefined) dbPatch.stage = patch.stage;
    if (patch.progress !== undefined) dbPatch.progress = Math.max(0, Math.min(100, Math.round(patch.progress)));
    if (patch.events !== undefined) dbPatch.events = patch.events;
    if (patch.reportId !== undefined) dbPatch.report_id = patch.reportId;
    if (patch.errorCode !== undefined) dbPatch.error_code = patch.errorCode;
    if (patch.errorMessage !== undefined) dbPatch.error_message = patch.errorMessage;
    if (patch.retryCount !== undefined) dbPatch.retry_count = patch.retryCount;
    if (patch.startedAt !== undefined) dbPatch.started_at = patch.startedAt;
    if (patch.completedAt !== undefined) dbPatch.completed_at = patch.completedAt;

    const { data } = await runDbQuery(
      'Update research job',
      () =>
        db
          .from('research_jobs')
          .update(dbPatch)
          .eq('job_id', jobId)
          .select()
          .single(),
      { configured }
    );
    return normalizeJob(data);
  }

  async function cancelForUser(jobId, userId) {
    const existing = await findByIdForUser(jobId, userId);
    if (!existing) return null;
    if (TERMINAL_JOB_STATUSES.has(existing.status)) return existing;

    const now = new Date().toISOString();
    const events = [
      ...existing.events,
      { timestamp: now, stage: 'Cancelled', progress: existing.progress, log: 'Job cancelled by user.' },
    ];
    return updateInternal(jobId, {
      status: 'CANCELLED',
      stage: 'Cancelled',
      events,
      completedAt: now,
    });
  }

  async function saveCompletedReport({ userId, company, reportType, content }) {
    const { data } = await runDbQuery(
      'Persist completed job report',
      () =>
        db
          .from('reports')
          .insert([{ user_id: userId, company, report_type: reportType, content }])
          .select('id')
          .single(),
      { configured }
    );
    return data?.id || null;
  }

  async function findReportByIdForUser(reportId, userId) {
    if (!reportId || !userId) return null;
    const { data } = await runDbQuery(
      'Fetch report for user',
      () =>
        db
          .from('reports')
          .select('*')
          .eq('id', reportId)
          .eq('user_id', userId)
          .maybeSingle(),
      { configured }
    );
    return data || null;
  }

  /**
   * Atomic conditional claim to prevent two workers from executing the same job.
   * Claims only when status === 'QUEUED' OR (status === 'RUNNING' AND lease_expires_at < now()).
   */
  async function claimJob(jobId, workerId, leaseMs = 120_000) {
    const nowIso = new Date().toISOString();
    const leaseUntil = new Date(Date.now() + leaseMs).toISOString();
    const { data } = await runDbQuery(
      'Claim research job lease',
      () =>
        db
          .from('research_jobs')
          .update({
            status: 'RUNNING',
            worker_id: workerId,
            heartbeat_at: nowIso,
            lease_expires_at: leaseUntil,
            started_at: nowIso,
            updated_at: nowIso,
          })
          .eq('job_id', jobId)
          .or(`status.eq.QUEUED,and(status.eq.RUNNING,lease_expires_at.lt.${nowIso})`)
          .select()
          .maybeSingle(),
      { configured }
    );
    return normalizeJob(data);
  }

  /**
   * Extends lease expiry while this worker is actively running the job.
   */
  async function renewLease(jobId, workerId, leaseMs = 120_000) {
    const nowIso = new Date().toISOString();
    const leaseUntil = new Date(Date.now() + leaseMs).toISOString();
    const { data } = await runDbQuery(
      'Renew research job lease',
      () =>
        db
          .from('research_jobs')
          .update({
            heartbeat_at: nowIso,
            lease_expires_at: leaseUntil,
            updated_at: nowIso,
          })
          .eq('job_id', jobId)
          .eq('worker_id', workerId)
          .eq('status', 'RUNNING')
          .select()
          .maybeSingle(),
      { configured }
    );
    return normalizeJob(data);
  }

  return {
    create,
    findByIdForUser,
    listForUser,
    listByStatus,
    claimJob,
    renewLease,
    updateInternal,
    cancelForUser,
    saveCompletedReport,
    findReportByIdForUser,
  };
}

export const researchJobRepository = createResearchJobRepository();

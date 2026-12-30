import assert from 'node:assert/strict';
import { createRequireAuth } from '../middleware/authMiddleware.js';
import { createResearchJobWorker } from '../services/researchJobWorker.js';

function createInMemoryJobRepo() {
  const jobs = new Map();
  const reports = new Map();

  return {
    jobs,
    reports,
    async create({ jobId, userId, inputPayload, maxRetries = 1 }) {
      const now = new Date().toISOString();
      const job = {
        jobId,
        userId,
        status: 'QUEUED',
        stage: 'Queued',
        progress: 0,
        inputPayload,
        events: [{ timestamp: now, stage: 'Queued', progress: 0, log: 'Research job queued.' }],
        reportId: null,
        errorCode: null,
        errorMessage: null,
        retryCount: 0,
        maxRetries,
        startedAt: null,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      jobs.set(jobId, job);
      return job;
    },
    async findByIdForUser(jobId, userId) {
      const job = jobs.get(jobId);
      if (!job || job.userId !== userId) return null;
      return { ...job, events: [...job.events] };
    },
    async listForUser(userId) {
      return Array.from(jobs.values()).filter((j) => j.userId === userId);
    },
    async listByStatus(status) {
      return Array.from(jobs.values()).filter((j) => j.status === status);
    },
    async updateInternal(jobId, patch) {
      const existing = jobs.get(jobId);
      if (!existing) throw new Error('Job not found');
      const updated = { ...existing, ...patch, updatedAt: new Date().toISOString() };
      jobs.set(jobId, updated);
      return { ...updated, events: [...updated.events] };
    },
    async cancelForUser(jobId, userId) {
      const existing = await this.findByIdForUser(jobId, userId);
      if (!existing) return null;
      if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(existing.status)) return existing;
      return this.updateInternal(jobId, {
        status: 'CANCELLED',
        stage: 'Cancelled',
        completedAt: new Date().toISOString(),
      });
    },
    async saveCompletedReport({ userId, company, reportType, content }) {
      const id = `rep_${reports.size + 1}`;
      reports.set(id, { id, user_id: userId, company, report_type: reportType, content });
      return id;
    },
    async findReportByIdForUser(reportId, userId) {
      const rep = reports.get(reportId);
      if (!rep || rep.user_id !== userId) return null;
      return rep;
    },
  };
}

function makeMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

// Test 1: Auth middleware rejects missing & invalid tokens and ignores spoofed user_id
{
  const requireAuth = createRequireAuth({
    verifyToken: async (token) => {
      if (token === 'token_user_a') return { id: 'user_a', email: 'a@example.com' };
      return null;
    },
  });

  // Missing token -> 401
  const resMissing = makeMockRes();
  let nextCalled = false;
  await requireAuth({ headers: {} }, resMissing, () => { nextCalled = true; });
  assert.equal(resMissing.statusCode, 401);
  assert.equal(resMissing.body.code, 'AUTH_REQUIRED');
  assert.equal(nextCalled, false);

  // Invalid token -> 401
  const resBad = makeMockRes();
  await requireAuth({ headers: { authorization: 'Bearer bad_token' } }, resBad, () => { nextCalled = true; });
  assert.equal(resBad.statusCode, 401);
  assert.equal(resBad.body.code, 'AUTH_INVALID_TOKEN');
  assert.equal(nextCalled, false);

  // Valid token with spoofed query/body user_id -> req.user.id is strictly 'user_a'
  const reqOk = {
    headers: { authorization: 'Bearer token_user_a' },
    query: { user_id: 'user_victim' },
    body: { user_id: 'user_victim' },
  };
  const resOk = makeMockRes();
  await requireAuth(reqOk, resOk, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(reqOk.user.id, 'user_a');
}

// Test 2: Async job lifecycle + cross-user isolation + disconnect recovery
{
  const repo = createInMemoryJobRepo();
  const worker = createResearchJobWorker({
    jobRepo: repo,
    orchestrate: async (_company, _type, _geo, _depth, onProgress) => {
      onProgress({ stage: 'Searching', progress: 30, log: 'Gathering sources' });
      onProgress({ stage: 'Auditing', progress: 80, log: 'Verifying claims' });
      return { sections: [{ type: 'executive_summary', title: 'Summary' }] };
    },
  });

  const job = await worker.enqueueReportJob({
    userId: 'user_a',
    inputPayload: { company: 'Acme Corp', type: 'Entire Report', geography: 'US' },
  });
  assert.equal(job.status, 'QUEUED');

  // Wait for background worker to finish (simulating disconnected browser)
  await new Promise((r) => setTimeout(r, 80));

  // Cross-user access: User B CANNOT read or cancel User A's job or report
  assert.equal(await repo.findByIdForUser(job.jobId, 'user_b'), null);
  assert.equal(await repo.cancelForUser(job.jobId, 'user_b'), null);
  assert.equal((await repo.listForUser('user_b')).length, 0);

  // Owner (User A) reconnects and recovers full progress history + reportId
  const completed = await repo.findByIdForUser(job.jobId, 'user_a');
  assert.equal(completed.status, 'COMPLETED');
  assert.equal(completed.progress, 100);
  assert.ok(completed.reportId);
  assert.ok(completed.events.some((e) => e.stage === 'Searching'));
  assert.ok(completed.events.some((e) => e.stage === 'Auditing'));

  const repForA = await repo.findReportByIdForUser(completed.reportId, 'user_a');
  const repForB = await repo.findReportByIdForUser(completed.reportId, 'user_b');
  assert.ok(repForA);
  assert.equal(repForB, null);
}

// Test 3: Startup recovery of stale RUNNING jobs (re-queues within retry budget, fails once exhausted)
{
  const repo = createInMemoryJobRepo();
  await repo.create({ jobId: 'job_stale_ok', userId: 'user_a', inputPayload: { company: 'Beta' }, maxRetries: 1 });
  await repo.updateInternal('job_stale_ok', { status: 'RUNNING', retryCount: 0 });

  await repo.create({ jobId: 'job_stale_max', userId: 'user_a', inputPayload: { company: 'Gamma' }, maxRetries: 1 });
  await repo.updateInternal('job_stale_max', { status: 'RUNNING', retryCount: 1 });

  const worker = createResearchJobWorker({
    jobRepo: repo,
    orchestrate: async () => ({ sections: [] }),
  });

  const summary = await worker.recoverStaleJobs();
  assert.equal(summary.recoveredRunning, 2);
  await new Promise((r) => setTimeout(r, 80));

  assert.equal((await repo.findByIdForUser('job_stale_ok', 'user_a')).status, 'COMPLETED');
  const exhausted = await repo.findByIdForUser('job_stale_max', 'user_a');
  assert.equal(exhausted.status, 'FAILED');
  assert.equal(exhausted.errorCode, 'WORKER_RESTART_EXHAUSTED');
}

console.log('ALL_AUTH_ISOLATION_AND_RESEARCH_JOB_TESTS_PASSED');

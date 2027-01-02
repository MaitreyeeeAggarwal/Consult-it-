import assert from 'node:assert/strict';
import twilio from 'twilio';
import {
  buildConversationRelayTwiml,
  buildWsToken,
  verifyWsTokenOpaque,
  validateTwilioWebhookSignature,
  validateTwilioWsSignature,
} from '../services/voice/twilioService.js';
import { createInterviewSessionService } from '../services/voice/interviewSessionService.js';
import { createVoiceTurnProcessor } from '../services/voice/voiceWebSocket.js';
import { createCallStatusService } from '../services/voice/callStatusService.js';
import { createTranscriptService } from '../services/voice/transcriptService.js';
import { decideNextInterviewTurn } from '../services/interviewDesigner/adaptiveQuestionEngine.js';

// Ensure deterministic HMAC signing secret for unit tests without touching real Twilio
process.env.VOICE_WS_SECRET = process.env.VOICE_WS_SECRET || 'test-ws-secret-mvp-only';
process.env.TWILIO_AUTH_TOKEN = process.env.TWILIO_AUTH_TOKEN || 'test-twilio-auth-token-mvp-only';
process.env.TWILIO_VALIDATE_WEBHOOKS = 'true';

function createMemoryRepo() {
  const interviews = new Map();
  const turns = new Map();
  const turnEventKeys = new Set();
  const consentRecords = [];
  const legacyConsents = [];
  const outbox = [];
  const evidence = [];
  const callEvents = new Set();

  return {
    interviews,
    turns,
    consentRecords,
    legacyConsents,
    outbox,
    evidence,
    async saveInterview(session) {
      interviews.set(session.interviewId, {
        interview_id: session.interviewId,
        campaign_id: session.campaignId,
        participant_id: session.participantId,
        interview_plan_id: session.interviewPlanId,
        interview_plan_version: session.interviewPlanVersion,
        call_sid: session.callSid,
        status: session.status,
        completion_reason: session.completionReason,
        started_at: session.startedAt,
        ended_at: session.endedAt,
        duration_seconds: session.durationSeconds,
        state_snapshot: session.stateSnapshot,
      });
      return session;
    },
    async findInterviewById(id) {
      return interviews.get(id) || null;
    },
    async findInterviewByCallSid(callSid) {
      for (const row of interviews.values()) {
        if (row.call_sid === callSid) return row;
      }
      return null;
    },
    async findInterviewByIdempotencyKey(key) {
      for (const row of interviews.values()) {
        if (row.state_snapshot?.idempotencyKey === key) return row;
      }
      return null;
    },
    async saveConsentRecord(rec) {
      consentRecords.push(rec);
      return rec;
    },
    async saveConsent(rec) {
      legacyConsents.push(rec);
    },
    async saveOutboxEntry(entry) {
      outbox.push(entry);
      return entry;
    },
    async insertTurnIdempotent(turn) {
      const eventKey = turn.sourceEventId ? `${turn.interviewId}::${turn.sourceEventId}` : null;
      const idxKey = `${turn.interviewId}::${turn.turnIndex}`;
      if ((eventKey && turnEventKeys.has(eventKey)) || turns.has(idxKey)) {
        return { inserted: false, turn: null };
      }
      if (eventKey) turnEventKeys.add(eventKey);
      const saved = { turn_id: `turn_${turns.size + 1}`, ...turn };
      turns.set(idxKey, saved);
      return { inserted: true, turn: saved };
    },
    async listTurns(interviewId) {
      return Array.from(turns.values())
        .filter((t) => t.interviewId === interviewId)
        .sort((a, b) => a.turnIndex - b.turnIndex);
    },
    async saveEvidence(items) {
      evidence.push(...items);
      return items;
    },
    async listEvidence(interviewId) {
      return evidence.filter((e) => e.interviewId === interviewId);
    },
    async recordCallEventIdempotent({ callSid, eventType, sequenceNumber = 0 }) {
      const key = `${callSid}::${eventType}::${sequenceNumber}`;
      if (callEvents.has(key)) return { duplicate: true, event: null };
      callEvents.add(key);
      return { duplicate: false, event: { key } };
    },
  };
}

const baseCampaign = {
  campaignId: 'camp_mvp',
  projectId: 'proj_mvp',
  ownerUserId: 'user_owner_1',
  researchPlanId: 'rplan_mvp',
  interviewPlanId: 'iplan_mvp',
  interviewPlanVersion: 1,
  targetSegment: 'Independent consultants',
  durationMinutes: 15,
  status: 'active',
  callingSchedule: '08:00-20:00 UTC',
};

const baseApprovedPlan = {
  planId: 'iplan_mvp',
  version: 1,
  status: 'approved',
  researchMode: 'mixed',
  durationMinutes: 15,
  consentRequirements: { discloseAi: true, recordingConsent: true, allowOptOut: true },
  learningObjectives: [
    { objectiveId: 'obj-1', description: 'Verify secondary research habits', priority: 9 },
    { objectiveId: 'obj-2', description: 'Identify paid research tools', priority: 8 },
  ],
  interviewGuide: [
    {
      questionId: 'q-1',
      text: 'Walk me through the last time you verified a market sizing claim.',
      phase: 'behaviour',
      learningObjectiveId: 'obj-1',
      questionType: 'behavioural',
      expectedEvidence: 'Actual verification workflow',
      priority: 9,
      isRequired: true,
      estimatedSeconds: 75,
      followUpStrategies: ['specific_example'],
      followUpPrompts: ['How did you handle conflicting numbers?'],
      status: 'pending',
      evidence: [],
    },
    {
      questionId: 'q-2',
      text: 'Which research tools do you currently pay for?',
      phase: 'alternatives',
      learningObjectiveId: 'obj-2',
      questionType: 'alternative',
      expectedEvidence: 'Paid tool stack',
      priority: 8,
      isRequired: true,
      estimatedSeconds: 75,
      followUpStrategies: ['quantify'],
      followUpPrompts: [],
      status: 'pending',
      evidence: [],
    },
  ],
};

const validContactConsent = {
  granted: true,
  consentSource: 'written_opt_in',
  purpose: 'Participate in ConsultIt pilot phone research interview',
  wordingShown: 'I consent to be contacted at my phone number for this research study.',
  grantedAt: '2027-01-01T10:00:00.000Z',
};

const withinWindowTime = new Date('2027-01-01T12:00:00.000Z');
const outsideWindowTime = new Date('2027-01-01T23:00:00.000Z');

// 1. Valid outbound test call (allowlisted, owner matches, active campaign, approved plan, contact consent)
{
  const repo = createMemoryRepo();
  const svc = createInterviewSessionService({
    campaignRepo: {
      findById: async () => baseCampaign,
      saveParticipant: async (p) => ({ participant_id: p.participantId }),
    },
    interviewPlanRepo: { findById: async () => baseApprovedPlan },
    voiceRepo: repo,
    allowlistEnv: '+14155550199',
    testModeEnv: 'true',
    placeCall: async () => ({ callSid: 'CA_MVP_1', status: 'initiated' }),
  });

  const res = await svc.startConsentedInterviewCall({
    campaignId: 'camp_mvp',
    toPhoneNumber: '+14155550199',
    contactConsent: validContactConsent,
    ownerUserId: 'user_owner_1',
    idempotencyKey: 'idem_001',
    now: withinWindowTime,
  });
  assert.equal(res.callSid, 'CA_MVP_1');
  assert.equal(res.duplicate, false);
  assert.equal(res.persistence_status, 'SAVED');
  assert.equal(repo.consentRecords[0].consent_type ?? repo.consentRecords[0].consentType, 'contact');
}

// 2. Missing contact consent (and bare boolean rejected)
{
  const svc = createInterviewSessionService({
    campaignRepo: { findById: async () => baseCampaign },
    interviewPlanRepo: { findById: async () => baseApprovedPlan },
    voiceRepo: createMemoryRepo(),
    allowlistEnv: '+14155550199',
    testModeEnv: 'true',
    placeCall: async () => ({ callSid: 'CA_FAIL', status: 'initiated' }),
  });
  await assert.rejects(
    () =>
      svc.startConsentedInterviewCall({
        campaignId: 'camp_mvp',
        toPhoneNumber: '+14155550199',
        explicitParticipantConsent: true,
        now: withinWindowTime,
      }),
    (err) => err.code === 'MISSING_CONTACT_CONSENT'
  );
}

// 3. Unapproved interview plan
{
  const svc = createInterviewSessionService({
    campaignRepo: { findById: async () => baseCampaign },
    interviewPlanRepo: { findById: async () => ({ ...baseApprovedPlan, status: 'draft' }) },
    voiceRepo: createMemoryRepo(),
    allowlistEnv: '+14155550199',
    testModeEnv: 'true',
    placeCall: async () => ({ callSid: 'CA_FAIL', status: 'initiated' }),
  });
  await assert.rejects(
    () =>
      svc.startConsentedInterviewCall({
        campaignId: 'camp_mvp',
        toPhoneNumber: '+14155550199',
        contactConsent: validContactConsent,
        now: withinWindowTime,
      }),
    (err) => err.code === 'PLAN_NOT_APPROVED'
  );
}

// 4. Invalid participant number (bad E.164 & non-allowlisted & outside window)
{
  const svc = createInterviewSessionService({
    campaignRepo: { findById: async () => baseCampaign },
    interviewPlanRepo: { findById: async () => baseApprovedPlan },
    voiceRepo: createMemoryRepo(),
    allowlistEnv: '+14155550199',
    testModeEnv: 'true',
    placeCall: async () => ({ callSid: 'CA_FAIL', status: 'initiated' }),
  });
  await assert.rejects(
    () =>
      svc.startConsentedInterviewCall({
        campaignId: 'camp_mvp',
        toPhoneNumber: '415-555-0199',
        contactConsent: validContactConsent,
        now: withinWindowTime,
      }),
    (err) => err.code === 'INVALID_PHONE_NUMBER'
  );
  await assert.rejects(
    () =>
      svc.startConsentedInterviewCall({
        campaignId: 'camp_mvp',
        toPhoneNumber: '+14155550999',
        contactConsent: validContactConsent,
        now: withinWindowTime,
      }),
    (err) => err.code === 'PHONE_NOT_ALLOWLISTED'
  );
  await assert.rejects(
    () =>
      svc.startConsentedInterviewCall({
        campaignId: 'camp_mvp',
        toPhoneNumber: '+14155550199',
        contactConsent: validContactConsent,
        now: outsideWindowTime,
      }),
    (err) => err.code === 'OUTSIDE_CALLING_WINDOW'
  );
}

// 5. Duplicate call prevention via idempotencyKey
{
  const repo = createMemoryRepo();
  let calls = 0;
  const svc = createInterviewSessionService({
    campaignRepo: {
      findById: async () => baseCampaign,
      saveParticipant: async (p) => ({ participant_id: p.participantId }),
    },
    interviewPlanRepo: { findById: async () => baseApprovedPlan },
    voiceRepo: repo,
    allowlistEnv: '+14155550199',
    testModeEnv: 'true',
    placeCall: async () => {
      calls += 1;
      return { callSid: `CA_IDEM_${calls}`, status: 'initiated' };
    },
  });

  const first = await svc.startConsentedInterviewCall({
    campaignId: 'camp_mvp',
    toPhoneNumber: '+14155550199',
    contactConsent: validContactConsent,
    idempotencyKey: 'dup_key_42',
    now: withinWindowTime,
  });
  const second = await svc.startConsentedInterviewCall({
    campaignId: 'camp_mvp',
    toPhoneNumber: '+14155550199',
    contactConsent: validContactConsent,
    idempotencyKey: 'dup_key_42',
    now: withinWindowTime,
  });
  assert.equal(calls, 1);
  assert.equal(first.interviewId, second.interviewId);
  assert.equal(second.duplicate, true);
}

// 6. Invalid Twilio signature (HTTP webhook & WS handshake)
{
  const url = 'https://example.com/api/voice/twiml?interviewId=int_1';
  const params = { CallSid: 'CA_SIG_1' };
  const bad = validateTwilioWebhookSignature({ signature: 'invalid-sig', url, params });
  assert.equal(bad, false);

  const validSig = twilio.getExpectedTwilioSignature(process.env.TWILIO_AUTH_TOKEN, url, params);
  assert.equal(validateTwilioWebhookSignature({ signature: validSig, url, params }), true);
  assert.equal(validateTwilioWsSignature({ signature: 'bad', url: 'wss://example.com/voice/relay' }), false);
}

// 7. Replayed WS token blocked
{
  const token = buildWsToken('int_replay_1', { callSid: 'CA_REP_1', ttlSeconds: 120 });
  const ok = verifyWsTokenOpaque(token, { expectedCallSid: 'CA_REP_1', consumeJti: true });
  assert.equal(ok.valid, true);
  assert.equal(ok.interviewId, 'int_replay_1');

  const replay = verifyWsTokenOpaque(token, { expectedCallSid: 'CA_REP_1', consumeJti: true });
  assert.equal(replay.valid, false);
  assert.equal(replay.reason, 'token_replayed');
}

// 8. Invalid call/session association blocked
{
  const repo = createMemoryRepo();
  await repo.saveInterview({
    interviewId: 'int_assoc',
    campaignId: 'camp_mvp',
    participantId: 'part_1',
    interviewPlanId: 'iplan_mvp',
    interviewPlanVersion: 1,
    callSid: 'CA_AUTHORIZED',
    status: 'initiated',
    stateSnapshot: { stage: 'awaiting_research_consent', turnCounter: 0 },
  });
  const proc = createVoiceTurnProcessor({ voiceRepo: repo });
  const mismatch = await proc.handleSetup({ interviewId: 'int_assoc', callSid: 'CA_INTRUDER' });
  assert.equal(mismatch.endCall, true);
  assert.equal(mismatch.reason, 'call_sid_mismatch');
}

// Helper to create an active interview session ready for turns
async function setupActiveSession(decideNextTurn) {
  const repo = createMemoryRepo();
  const transcriptSvc = createTranscriptService({ repo });
  const svc = createInterviewSessionService({
    campaignRepo: {
      findById: async () => baseCampaign,
      saveParticipant: async (p) => ({ participant_id: p.participantId }),
    },
    interviewPlanRepo: { findById: async () => baseApprovedPlan },
    voiceRepo: repo,
    allowlistEnv: '+14155550199',
    testModeEnv: 'true',
    placeCall: async () => ({ callSid: 'CA_ACT_1', status: 'initiated' }),
  });
  const started = await svc.startConsentedInterviewCall({
    campaignId: 'camp_mvp',
    toPhoneNumber: '+14155550199',
    contactConsent: validContactConsent,
    now: withinWindowTime,
  });
  const proc = createVoiceTurnProcessor({ voiceRepo: repo, transcriptSvc, decideNextTurn });
  await proc.handleSetup({ interviewId: started.interviewId, callSid: 'CA_ACT_1' });
  return { repo, proc, transcriptSvc, interviewId: started.interviewId };
}

// 9. Partial transcription ignored (`last: false`)
// 10. Completed transcription processed (`last: true`)
{
  const { proc, interviewId, repo } = await setupActiveSession();
  const partial = await proc.handlePrompt({
    interviewId,
    voicePrompt: 'Yes I',
    last: false,
    sourceEventId: 'p_1',
  });
  assert.equal(partial.partial, true);
  assert.equal(partial.replyText, null);
  assert.equal((await repo.listTurns(interviewId)).length, 1); // only intro turn

  const finalRes = await proc.handlePrompt({
    interviewId,
    voicePrompt: 'Yes, I consent to participate.',
    last: true,
    sourceEventId: 'p_2',
  });
  assert.equal(finalRes.researchConsentGranted, true);
}

// 11. Adaptive follow-up
// 12. Already answered question skipped (delegated to adaptiveQuestionEngine)
{
  const { proc, interviewId } = await setupActiveSession(async ({ state }) => ({
    action: 'follow_up',
    nextQuestion: 'How did you resolve the conflicting figure you found?',
    linkedObjectiveIds: ['obj-1'],
    objectiveUpdates: [{ objectiveId: 'obj-1', status: 'partial' }],
    newEvidence: [
      {
        claim: 'Manually cross-checked figures',
        supportingQuote: 'I checked two primary filings',
        evidenceType: 'observed_behaviour',
        confidence: 'high',
      },
    ],
  }));

  await proc.handlePrompt({ interviewId, voicePrompt: 'Yes I agree', sourceEventId: 'c1' });
  await proc.handlePrompt({ interviewId, voicePrompt: 'Yes you may record', sourceEventId: 'c2' });
  const followUp = await proc.handlePrompt({
    interviewId,
    voicePrompt: 'I checked two primary filings before trusting the number.',
    sourceEventId: 'a1',
  });
  assert.equal(followUp.action, 'follow_up');
  assert.equal(followUp.evidenceCount, 1);

  // Already answered question test via decideNextInterviewTurn
  const skipDecision = await decideNextInterviewTurn({
    state: {
      interviewGuide: baseApprovedPlan.interviewGuide,
      answeredQuestionIds: ['q-1'],
      learningObjectives: [
        { objectiveId: 'obj-1', description: 'Verify habits', status: 'answered' },
        { objectiveId: 'obj-2', description: 'Paid tools', status: 'unanswered' },
      ],
      conversationHistory: [],
      remainingTimeSeconds: 600,
    },
    latestAnswer: 'I already answered q-1.',
    llmCaller: async () => {
      throw new Error('Force deterministic next unanswered selection');
    },
  });
  assert.equal(skipDecision.nextQuestion, baseApprovedPlan.interviewGuide[1].text);
}

// 13. Participant interruption cancels stale LLM reply
{
  let interrupted = false;
  const { proc, interviewId } = await setupActiveSession(async () => {
    interrupted = true;
    return {
      action: 'follow_up',
      nextQuestion: 'Stale reply that MUST NOT be spoken',
      linkedObjectiveIds: ['obj-1'],
      objectiveUpdates: [],
      newEvidence: [],
    };
  });
  await proc.handlePrompt({ interviewId, voicePrompt: 'Yes I agree', sourceEventId: 'i1' });
  await proc.handlePrompt({ interviewId, voicePrompt: 'Yes record', sourceEventId: 'i2' });
  const cancelled = await proc.handlePrompt({
    interviewId,
    voicePrompt: 'Well, I usually...',
    sourceEventId: 'i3',
    isStale: () => interrupted,
  });
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.replyText, null);
}

// 14. LLM timeout fallback to next approved question
{
  const { proc, interviewId } = await setupActiveSession(async () => {
    throw new Error('LLM timeout after 15000ms');
  });
  await proc.handlePrompt({ interviewId, voicePrompt: 'Yes I agree', sourceEventId: 't1' });
  await proc.handlePrompt({ interviewId, voicePrompt: 'Yes record', sourceEventId: 't2' });
  const res = await proc.handlePrompt({
    interviewId,
    voicePrompt: 'I use spreadsheets.',
    sourceEventId: 't3',
  });
  assert.equal(res.endCall, false);
  assert.equal(res.replyText, baseApprovedPlan.interviewGuide[1].text);
}

// 15. Research consent refusal ends interview immediately
{
  const { proc, interviewId, repo } = await setupActiveSession();
  const declined = await proc.handlePrompt({
    interviewId,
    voicePrompt: 'No, I do not consent to participate.',
    sourceEventId: 'r1',
  });
  assert.equal(declined.consentDeclined, true);
  assert.equal(declined.endCall, true);
  assert.equal((await repo.findInterviewById(interviewId)).status, 'opted_out');
}

// 16. Audio recording refusal continues unrecorded interview WITH live-transcription reminder
{
  const { proc, interviewId, repo } = await setupActiveSession();
  await proc.handlePrompt({ interviewId, voicePrompt: 'Yes, I consent to participate.', sourceEventId: 'rec1' });
  const noRec = await proc.handlePrompt({
    interviewId,
    voicePrompt: 'Please do not record audio.',
    sourceEventId: 'rec2',
  });
  assert.equal(noRec.endCall, false);
  assert.equal(noRec.recordingConsentGranted, false);
  assert.ok(noRec.replyText.toLowerCase().includes('live speech transcription'));
  assert.ok(noRec.replyText.includes(baseApprovedPlan.interviewGuide[0].text));
  assert.equal((await repo.findInterviewById(interviewId)).state_snapshot.consent.recordingConsent, false);
}

// 17. Participant withdrawal stops interview immediately
{
  const { proc, interviewId, repo } = await setupActiveSession();
  await proc.handlePrompt({ interviewId, voicePrompt: 'Yes I agree', sourceEventId: 'w1' });
  await proc.handlePrompt({ interviewId, voicePrompt: 'No recording', sourceEventId: 'w2' });
  const withdrawn = await proc.handlePrompt({
    interviewId,
    voicePrompt: 'I withdraw my consent, please stop the interview.',
    sourceEventId: 'w3',
  });
  assert.equal(withdrawn.withdrawn, true);
  assert.equal(withdrawn.endCall, true);
  assert.equal((await repo.findInterviewById(interviewId)).status, 'opted_out');
}

// 18. WebSocket reconnect preserves persisted state & consent
{
  const { proc, interviewId } = await setupActiveSession();
  await proc.handlePrompt({ interviewId, voicePrompt: 'Yes I agree', sourceEventId: 'rc1' });
  await proc.handlePrompt({ interviewId, voicePrompt: 'No recording', sourceEventId: 'rc2' });
  const reconnected = await proc.handleSetup({ interviewId, callSid: 'CA_ACT_1' });
  assert.equal(reconnected.reconnected, true);
  assert.equal(reconnected.state.consent.researchConsent, true);
  assert.equal(reconnected.state.consent.recordingConsent, false);
}

// 19. Transcript persistence + outbox fallback on persistent DB error
{
  const failingOutbox = [];
  const transcriptSvc = createTranscriptService({
    maxRetries: 1,
    retryBaseMs: 1,
    repo: {
      insertTurnIdempotent: async () => {
        throw new Error('Supabase down');
      },
      saveOutboxEntry: async (e) => {
        failingOutbox.push(e);
        return e;
      },
    },
  });
  const res = await transcriptSvc.appendTurn({
    interviewId: 'int_outbox',
    turnIndex: 1,
    sourceEventId: 'ev_out_1',
    role: 'participant',
    text: 'Saved to outbox on failure',
  });
  assert.equal(res.persistence_status, 'FAILED');
  assert.equal(transcriptSvc.hasUnresolvedWrites('int_outbox'), true);
  assert.equal(failingOutbox.length, 1);
}

// 20. Duplicate webhook/event handling + TwiML zero-PII check
{
  const repo = createMemoryRepo();
  const statusSvc = createCallStatusService({ repo });
  const first = await statusSvc.handleStatusCallback({
    callSid: 'CA_DUP_1',
    callStatus: 'completed',
    sequenceNumber: 2,
    callDuration: 90,
  });
  const second = await statusSvc.handleStatusCallback({
    callSid: 'CA_DUP_1',
    callStatus: 'completed',
    sequenceNumber: 2,
    callDuration: 90,
  });
  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);

  const twiml = buildConversationRelayTwiml({
    interviewId: 'int_secret_99',
    callSid: 'CA_DUP_1',
    publicBaseUrl: 'https://consultit-backend.onrender.com',
  });
  assert.ok(twiml.includes('name="sessionToken"'));
  assert.ok(!twiml.includes('int_secret_99'));
  assert.ok(!twiml.includes('+1415555'));
}

console.log('ALL_20_VOICE_MVP_SCENARIOS_PASSED');

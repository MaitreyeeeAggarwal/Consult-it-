import assert from 'node:assert/strict';
import { buildConversationRelayTwiml } from '../services/voice/twilioService.js';
import { createInterviewSessionService } from '../services/voice/interviewSessionService.js';
import { createVoiceTurnProcessor } from '../services/voice/voiceWebSocket.js';
import { createCallStatusService } from '../services/voice/callStatusService.js';
import { createTranscriptService } from '../services/voice/transcriptService.js';
import { decideNextInterviewTurn } from '../services/interviewDesigner/adaptiveQuestionEngine.js';
import { PersistenceError } from '../repositories/persistenceUtils.js';

function createInMemoryVoiceRepo() {
  const interviews = new Map();
  const turns = new Map(); // key: `${interviewId}::${turnIndex}`
  const turnEventKeys = new Set(); // key: `${interviewId}::${sourceEventId}`
  const consents = [];
  const evidence = [];
  const callEvents = new Set();

  return {
    interviews,
    consents,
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
    async saveConsent(record) {
      consents.push(record);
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

const sampleCampaign = {
  campaignId: 'camp_vtest',
  projectId: 'proj_vtest',
  researchPlanId: 'rplan_vtest',
  interviewPlanId: 'iplan_vtest',
  interviewPlanVersion: 1,
  targetSegment: 'Independent consultants',
  durationMinutes: 15,
};

const sampleApprovedPlan = {
  planId: 'iplan_vtest',
  version: 1,
  status: 'approved',
  researchMode: 'mixed',
  durationMinutes: 15,
  consentRequirements: { discloseAi: true, recordingConsent: true, allowOptOut: true },
  learningObjectives: [
    { objectiveId: 'obj-1', description: 'Understand research verification workflow', priority: 9 },
    { objectiveId: 'obj-2', description: 'Identify paid tools', priority: 8 },
  ],
  interviewGuide: [
    {
      questionId: 'q-1',
      text: 'Walk me through the last time you researched a new market for a client.',
      phase: 'behaviour',
      learningObjectiveId: 'obj-1',
      questionType: 'behavioural',
      expectedEvidence: 'Actual workflow steps',
      priority: 9,
      isRequired: true,
      estimatedSeconds: 75,
      followUpStrategies: ['specific_example'],
      followUpPrompts: ['How did you verify those figures?'],
      status: 'pending',
      evidence: [],
    },
    {
      questionId: 'q-2',
      text: 'Which research tools do you currently pay for?',
      phase: 'alternatives',
      learningObjectiveId: 'obj-2',
      questionType: 'alternative',
      expectedEvidence: 'Existing paid tools',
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

const sampleContactConsent = {
  granted: true,
  consentSource: 'written_opt_in',
  purpose: 'Pilot voice research interview',
  wordingShown: 'I agree to be contacted by phone for a ConsultIt AI research interview.',
  grantedAt: '2027-01-01T10:00:00.000Z',
};

// Test 1: TwiML uses ConversationRelay (NOT raw Media Streams) with opaque sessionToken
{
  const twiml = buildConversationRelayTwiml({
    interviewId: 'int_123',
    publicBaseUrl: 'https://consultit-test.ngrok.app',
  });
  assert.ok(twiml.includes('<ConversationRelay'), 'TwiML must use <ConversationRelay>');
  assert.ok(twiml.includes('wss://consultit-test.ngrok.app/voice/relay'), 'Must use wss:// /voice/relay WS URL');
  assert.ok(twiml.includes('applicationReconnect="true"'), 'Must enable applicationReconnect');
  assert.ok(twiml.includes('interruptible="any"'), 'Must enable interruptible="any"');
  assert.ok(!twiml.includes('<Stream'), 'Must NOT use raw Media Streams');
  assert.ok(!twiml.includes('int_123'), 'Must NOT expose raw interviewId in TwiML XML');
  assert.ok(twiml.toLowerCase().includes('ai research interviewer'), 'Must disclose AI interviewer');
  assert.ok(twiml.toLowerCase().includes('live speech transcription'), 'Must disclose live speech transcription');
}

// Test 2: CRITICAL SAFETY — If session persistence fails, NO outbound Twilio call is placed!
{
  let twilioCalled = false;
  const failingVoiceRepo = {
    async saveInterview() {
      throw new PersistenceError('Supabase unreachable', { code: 'SUPABASE_UNREACHABLE', status: 503 });
    },
  };
  const sessionSvc = createInterviewSessionService({
    campaignRepo: {
      findById: async () => sampleCampaign,
      saveParticipant: async (p) => ({ participant_id: p.participantId }),
    },
    interviewPlanRepo: { findById: async () => sampleApprovedPlan },
    voiceRepo: failingVoiceRepo,
    allowlistEnv: '+14155550123',
    testModeEnv: 'true',
    placeCall: async () => {
      twilioCalled = true;
      return { callSid: 'CA_SHOULD_NOT_HAPPEN', status: 'initiated' };
    },
  });

  await assert.rejects(
    () =>
      sessionSvc.startConsentedInterviewCall({
        campaignId: 'camp_vtest',
        toPhoneNumber: '+14155550123',
        contactConsent: sampleContactConsent,
      }),
    (err) => err instanceof PersistenceError
  );
  assert.equal(twilioCalled, false, 'Twilio call MUST NOT be placed when session persistence fails');
}

// Test 3: Rejects call without structured contactConsent or with unapproved plan
{
  const sessionSvc = createInterviewSessionService({
    campaignRepo: { findById: async () => sampleCampaign },
    interviewPlanRepo: { findById: async () => ({ ...sampleApprovedPlan, status: 'draft' }) },
    voiceRepo: createInMemoryVoiceRepo(),
    allowlistEnv: '+14155550123',
    testModeEnv: 'true',
    placeCall: async () => ({ callSid: 'CA_NEVER', status: 'initiated' }),
  });

  await assert.rejects(
    () =>
      sessionSvc.startConsentedInterviewCall({
        campaignId: 'camp_vtest',
        toPhoneNumber: '+14155550123',
        explicitParticipantConsent: false,
      }),
    /consent/i
  );

  await assert.rejects(
    () =>
      sessionSvc.startConsentedInterviewCall({
        campaignId: 'camp_vtest',
        toPhoneNumber: '+14155550123',
        contactConsent: sampleContactConsent,
      }),
    /APPROVED/i
  );
}

// Test 4: Full lifecycle — setup -> research consent -> recording consent -> opening Q -> LLM fallback -> duplicate turn -> reconnect -> opt-out -> status callback
{
  const voiceRepo = createInMemoryVoiceRepo();
  const transcriptSvc = createTranscriptService({ repo: voiceRepo });
  let placeCallCount = 0;
  const sessionSvc = createInterviewSessionService({
    campaignRepo: {
      findById: async () => sampleCampaign,
      saveParticipant: async (p) => ({ participant_id: p.participantId }),
    },
    interviewPlanRepo: { findById: async () => sampleApprovedPlan },
    voiceRepo,
    allowlistEnv: '+14155550123',
    testModeEnv: 'true',
    placeCall: async () => {
      placeCallCount += 1;
      return { callSid: 'CA_TEST_001', status: 'initiated' };
    },
  });

  const started = await sessionSvc.startConsentedInterviewCall({
    campaignId: 'camp_vtest',
    toPhoneNumber: '+14155550123',
    contactConsent: sampleContactConsent,
  });
  assert.equal(placeCallCount, 1);
  assert.equal(started.persistence_status, 'SAVED');

  // Wire adaptive engine with failing LLM to confirm safe fallback to approved q-2
  const processor = createVoiceTurnProcessor({
    voiceRepo,
    transcriptSvc,
    decideNextTurn: ({ state, latestAnswer }) =>
      decideNextInterviewTurn({
        state,
        latestAnswer,
        llmCaller: async () => {
          throw new Error('TimeoutError: LLM timed out');
        },
      }),
  });

  // Setup call
  const setupRes = await processor.handleSetup({
    interviewId: started.interviewId,
    callSid: 'CA_TEST_001',
  });
  assert.equal(setupRes.endCall, false);
  assert.equal(setupRes.reconnected, false);

  // Unclear research consent -> clarifies
  const unclear = await processor.handlePrompt({
    interviewId: started.interviewId,
    voicePrompt: 'Uh what was that?',
    sourceEventId: 'evt_1',
  });
  assert.equal(unclear.endCall, false);
  assert.ok(unclear.replyText.toLowerCase().includes('permission'));

  // Grant research consent -> separately requests audio recording consent
  const researchGranted = await processor.handlePrompt({
    interviewId: started.interviewId,
    voicePrompt: 'Yes, I consent, go ahead.',
    sourceEventId: 'evt_2',
  });
  assert.equal(researchGranted.researchConsentGranted, true);
  assert.ok(researchGranted.replyText.toLowerCase().includes('audio recording'));

  // Duplicate event evt_2 -> ignored (no duplicate reply!)
  const dup = await processor.handlePrompt({
    interviewId: started.interviewId,
    voicePrompt: 'Yes, I consent, go ahead.',
    sourceEventId: 'evt_2',
  });
  assert.equal(dup.duplicate, true);
  assert.equal(dup.replyText, null);

  // Grant recording consent -> asks opening approved question q-1
  const recGranted = await processor.handlePrompt({
    interviewId: started.interviewId,
    voicePrompt: 'Yes, recording is fine.',
    sourceEventId: 'evt_2b',
  });
  assert.equal(recGranted.recordingConsentGranted, true);
  assert.ok(recGranted.replyText.includes(sampleApprovedPlan.interviewGuide[0].text));
  assert.equal(voiceRepo.consents.at(-1).recordingConsent, true);

  // Active turn with LLM timeout -> falls back safely to approved q-2
  const active = await processor.handlePrompt({
    interviewId: started.interviewId,
    voicePrompt: 'I used Perplexity and checked the financial numbers manually.',
    sourceEventId: 'evt_3',
  });
  assert.equal(active.endCall, false);
  assert.equal(active.replyText, sampleApprovedPlan.interviewGuide[1].text);
  // IMPORTANT: Interview is NOT marked completed while call is still active
  assert.equal((await voiceRepo.findInterviewById(started.interviewId)).status, 'in-progress');

  // Disconnect & reconnect -> reloads from DB, preserves consent & resumes cleanly
  const reconnect = await processor.handleSetup({
    interviewId: started.interviewId,
    callSid: 'CA_TEST_001',
  });
  assert.equal(reconnect.reconnected, true);
  assert.equal(reconnect.state.consent.recordingConsent, true);

  // Opt-out mid-call -> ends gracefully & records opt-out
  const optOut = await processor.handlePrompt({
    interviewId: started.interviewId,
    voicePrompt: 'Please stop, I want to opt out.',
    sourceEventId: 'evt_4',
  });
  assert.equal(optOut.optedOut, true);
  assert.equal(optOut.endCall, true);
  assert.equal((await voiceRepo.findInterviewById(started.interviewId)).status, 'opted_out');

  // Twilio status callback idempotency
  const statusSvc = createCallStatusService({ repo: voiceRepo });
  const cb1 = await statusSvc.handleStatusCallback({
    callSid: 'CA_TEST_001',
    callStatus: 'completed',
    sequenceNumber: 4,
    callDuration: 185,
    interviewId: started.interviewId,
  });
  assert.equal(cb1.duplicate, false);
  assert.equal(cb1.isTerminal, true);
  // Preserves opted_out rather than overwriting with generic completed
  assert.equal(cb1.status, 'opted_out');

  const cb2 = await statusSvc.handleStatusCallback({
    callSid: 'CA_TEST_001',
    callStatus: 'completed',
    sequenceNumber: 4,
    callDuration: 185,
    interviewId: started.interviewId,
  });
  assert.equal(cb2.duplicate, true);
}

console.log('ALL_VOICE_INTEGRATION_TESTS_PASSED');

import { supabase as defaultSupabase, isSupabaseConfigured as defaultConfigured } from '../config/db.js';
import { runDbQuery } from './persistenceUtils.js';

export function createVoiceRepository({
  db = defaultSupabase,
  configured = defaultConfigured,
} = {}) {
  async function saveInterview(session) {
    await runDbQuery(
      'Save interview session',
      () =>
        db.from('interviews').upsert(
          [
            {
              interview_id: session.interviewId,
              campaign_id: session.campaignId,
              participant_id: session.participantId || null,
              interview_plan_id: session.interviewPlanId,
              interview_plan_version: session.interviewPlanVersion,
              call_sid: session.callSid || null,
              status: session.status,
              completion_reason: session.completionReason || null,
              started_at: session.startedAt || null,
              ended_at: session.endedAt || null,
              duration_seconds: session.durationSeconds ?? null,
              state_snapshot: session.stateSnapshot || {},
              updated_at: new Date().toISOString(),
            },
          ],
          { onConflict: 'interview_id' }
        ),
      { configured }
    );
    return session;
  }

  async function findInterviewById(interviewId) {
    const { data } = await runDbQuery(
      'Fetch interview session',
      () => db.from('interviews').select('*').eq('interview_id', interviewId).maybeSingle(),
      { configured }
    );
    return data || null;
  }

  async function findInterviewByCallSid(callSid) {
    const { data } = await runDbQuery(
      'Fetch interview by call SID',
      () => db.from('interviews').select('*').eq('call_sid', callSid).maybeSingle(),
      { configured }
    );
    return data || null;
  }

  async function findInterviewByIdempotencyKey(idempotencyKey) {
    if (!idempotencyKey) return null;
    const { data } = await runDbQuery(
      'Fetch interview by idempotency key',
      () =>
        db
          .from('interviews')
          .select('*')
          .eq('state_snapshot->>idempotencyKey', String(idempotencyKey))
          .maybeSingle(),
      { configured }
    );
    return data || null;
  }

  async function saveOutboxEntry(entry) {
    const { data } = await runDbQuery(
      'Save transcript outbox entry',
      () =>
        db
          .from('transcript_outbox')
          .insert([
            {
              interview_id: entry.interviewId,
              turn_index: entry.turnIndex,
              source_event_id: entry.sourceEventId || null,
              role: entry.role,
              text: entry.text,
              linked_objective_ids: entry.linkedObjectiveIds || [],
              last_error: entry.lastError || null,
              attempts: Number(entry.attempts) || 0,
              status: 'pending',
            },
          ])
          .select()
          .maybeSingle(),
      { configured }
    );
    return data || null;
  }

  /**
   * Saves a single typed consent record ('contact' | 'research' | 'recording')
   * into the 3-tier public.consent_records audit table.
   */
  async function saveConsentRecord({
    projectId = null,
    participantId = null,
    interviewId = null,
    consentType,
    granted,
    consentSource = 'verbal_call_disclosure',
    purpose = 'Active research interview',
    wordingShown = 'Disclosed AI research interviewer and requested consent before proceeding.',
    grantedAt = null,
    revokedAt = null,
    recordedBy = null,
  }) {
    const { data } = await runDbQuery(
      'Save consent record',
      () =>
        db
          .from('consent_records')
          .insert([
            {
              project_id: projectId,
              participant_id: participantId,
              interview_id: interviewId,
              consent_type: consentType,
              granted: Boolean(granted),
              consent_source: consentSource,
              purpose,
              wording_shown: wordingShown,
              granted_at: grantedAt || new Date().toISOString(),
              revoked_at: revokedAt,
              recorded_by: recordedBy,
            },
          ])
          .select()
          .single(),
      { configured }
    );
    return data || null;
  }

  /**
   * Backwards-compatible wrapper that writes distinct 'research' and 'recording'
   * records to public.consent_records (legacy interview_consent table has 0 rows
   * and is preserved untouched in DB until explicitly deprecated).
   */
  async function saveConsent(record) {
    const nowIso = new Date().toISOString();
    const researchGranted = !record.optedOut && Boolean(record.researchConsent ?? record.recordingConsent);
    const recordingGranted = !record.optedOut && Boolean(record.recordingConsent);

    await saveConsentRecord({
      participantId: record.participantId || null,
      interviewId: record.interviewId,
      consentType: 'research',
      granted: researchGranted,
      consentSource: 'verbal_call_disclosure',
      purpose: 'Conduct AI-assisted research interview',
      wordingShown: 'Hello, I am an AI research interviewer calling from ConsultIt. Do I have your consent to participate in this research interview?',
      grantedAt: record.consentTimestamp || nowIso,
      revokedAt: record.optOutAt || null,
    });

    await saveConsentRecord({
      participantId: record.participantId || null,
      interviewId: record.interviewId,
      consentType: 'recording',
      granted: recordingGranted,
      consentSource: 'verbal_call_disclosure',
      purpose: 'Transcribe conversation for research notes',
      wordingShown: 'Separately, may I transcribe our conversation for research notes?',
      grantedAt: record.consentTimestamp || nowIso,
      revokedAt: record.optOutAt || null,
    });
  }

  /**
   * Idempotent turn insert: ignores duplicate (interview_id, source_event_id) or (interview_id, turn_index).
   */
  async function insertTurnIdempotent(turn) {
    const conflictKey = turn.sourceEventId ? 'interview_id,source_event_id' : 'interview_id,turn_index';
    const { data, error } = await runDbQuery(
      'Save interview turn',
      () =>
        db
          .from('interview_turns')
          .upsert(
            [
              {
                interview_id: turn.interviewId,
                turn_index: turn.turnIndex,
                source_event_id: turn.sourceEventId || null,
                role: turn.role,
                text: turn.text,
                linked_objective_ids: turn.linkedObjectiveIds || [],
              },
            ],
            { onConflict: conflictKey, ignoreDuplicates: true }
          )
          .select()
          .maybeSingle(),
      { configured }
    );
    if (error) throw error;
    return { inserted: Boolean(data), turn: data || null };
  }

  async function listTurns(interviewId) {
    const { data } = await runDbQuery(
      'List interview turns',
      () =>
        db
          .from('interview_turns')
          .select('*')
          .eq('interview_id', interviewId)
          .order('turn_index', { ascending: true }),
      { configured }
    );
    return data || [];
  }

  async function saveEvidence(items = []) {
    if (!items.length) return [];
    const { data } = await runDbQuery(
      'Save interview evidence',
      () =>
        db
          .from('interview_evidence')
          .insert(
            items.map((item) => ({
              interview_id: item.interviewId,
              turn_id: item.turnId || null,
              claim: item.claim,
              supporting_quote: item.supportingQuote,
              evidence_type: item.evidenceType,
              source_type: 'real_primary',
              confidence: item.confidence || 'medium',
            }))
          )
          .select(),
      { configured }
    );
    return data || [];
  }

  async function listEvidence(interviewId) {
    const { data } = await runDbQuery(
      'List interview evidence',
      () =>
        db
          .from('interview_evidence')
          .select('*')
          .eq('interview_id', interviewId)
          .order('created_at', { ascending: true }),
      { configured }
    );
    return data || [];
  }

  /**
   * Idempotent Twilio call status event recording.
   * Returns { duplicate: true } when (call_sid, event_type, sequence_number) already exists.
   */
  async function recordCallEventIdempotent({ callSid, eventType, sequenceNumber = 0, payload = {} }) {
    const { data } = await runDbQuery(
      'Record call event',
      () =>
        db
          .from('call_events')
          .upsert(
            [
              {
                call_sid: callSid,
                event_type: eventType,
                sequence_number: Number(sequenceNumber) || 0,
                payload,
              },
            ],
            { onConflict: 'call_sid,event_type,sequence_number', ignoreDuplicates: true }
          )
          .select()
          .maybeSingle(),
      { configured }
    );
    return { duplicate: !data, event: data || null };
  }

  return {
    saveInterview,
    findInterviewById,
    findInterviewByCallSid,
    findInterviewByIdempotencyKey,
    saveOutboxEntry,
    saveConsentRecord,
    saveConsent,
    insertTurnIdempotent,
    listTurns,
    saveEvidence,
    listEvidence,
    recordCallEventIdempotent,
  };
}

export const voiceRepository = createVoiceRepository();

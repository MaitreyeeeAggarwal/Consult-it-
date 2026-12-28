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

  async function saveConsent(record) {
    await runDbQuery(
      'Save interview consent',
      () =>
        db.from('interview_consent').insert([
          {
            participant_id: record.participantId || null,
            interview_id: record.interviewId,
            disclosed_ai: Boolean(record.disclosedAi),
            recording_consent: Boolean(record.recordingConsent),
            opted_out: Boolean(record.optedOut),
            consent_timestamp: record.consentTimestamp || null,
            opt_out_at: record.optOutAt || null,
          },
        ]),
      { configured }
    );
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
    saveConsent,
    insertTurnIdempotent,
    listTurns,
    saveEvidence,
    listEvidence,
    recordCallEventIdempotent,
  };
}

export const voiceRepository = createVoiceRepository();

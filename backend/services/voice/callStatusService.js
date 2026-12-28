import { voiceRepository as defaultVoiceRepository } from '../../repositories/voiceRepository.js';

const TERMINAL_STATUSES = new Set(['completed', 'failed', 'busy', 'no-answer', 'canceled']);
const STATUS_RANK = {
  created: 0,
  initiating: 1,
  initiated: 2,
  ringing: 3,
  'in-progress': 4,
  completed: 5,
  failed: 5,
  busy: 5,
  'no-answer': 5,
  canceled: 5,
  opted_out: 5,
};

export function createCallStatusService({ repo = defaultVoiceRepository } = {}) {
  /**
   * Idempotently processes a Twilio call status callback.
   * Never marks an interview as 'completed' before Twilio sends a terminal status callback.
   */
  async function handleStatusCallback({ callSid, callStatus, sequenceNumber = 0, callDuration, interviewId, payload = {} }) {
    const normalizedStatus = String(callStatus || '').trim().toLowerCase();
    const { duplicate } = await repo.recordCallEventIdempotent({
      callSid,
      eventType: `status:${normalizedStatus}`,
      sequenceNumber,
      payload,
    });

    if (duplicate) {
      return { duplicate: true, status: normalizedStatus, persistence_status: 'SAVED' };
    }

    const session = interviewId
      ? await repo.findInterviewById(interviewId)
      : await repo.findInterviewByCallSid(callSid);

    if (!session) {
      return { duplicate: false, found: false, status: normalizedStatus, persistence_status: 'SAVED' };
    }

    const currentRank = STATUS_RANK[session.status] ?? 0;
    const nextRank = STATUS_RANK[normalizedStatus] ?? 0;
    const shouldAdvance = nextRank >= currentRank;

    const isTerminal = TERMINAL_STATUSES.has(normalizedStatus);
    const nowIso = new Date().toISOString();

    const updatedStatus = shouldAdvance
      ? session.status === 'opted_out' && normalizedStatus === 'completed'
        ? 'opted_out'
        : normalizedStatus
      : session.status;

    const nextSession = {
      interviewId: session.interview_id,
      campaignId: session.campaign_id,
      participantId: session.participant_id,
      interviewPlanId: session.interview_plan_id,
      interviewPlanVersion: session.interview_plan_version,
      callSid: session.call_sid || callSid,
      status: updatedStatus,
      completionReason: isTerminal
        ? session.completion_reason || `twilio_${normalizedStatus}`
        : session.completion_reason,
      startedAt:
        normalizedStatus === 'in-progress' && !session.started_at
          ? nowIso
          : session.started_at,
      endedAt: isTerminal && !session.ended_at ? nowIso : session.ended_at,
      durationSeconds:
        callDuration !== undefined ? Number(callDuration) : session.duration_seconds,
      stateSnapshot: isTerminal
        ? { ...(session.state_snapshot || {}), stage: 'ended' }
        : session.state_snapshot || {},
    };

    await repo.saveInterview(nextSession);

    return {
      duplicate: false,
      found: true,
      interviewId: nextSession.interviewId,
      status: nextSession.status,
      isTerminal,
      persistence_status: 'SAVED',
    };
  }

  return { handleStatusCallback };
}

export const callStatusService = createCallStatusService();

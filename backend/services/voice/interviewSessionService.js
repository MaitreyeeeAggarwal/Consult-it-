import crypto from 'node:crypto';
import { campaignRepository as defaultCampaignRepo } from '../../repositories/campaignRepository.js';
import { interviewPlanRepository as defaultInterviewPlanRepo } from '../../repositories/interviewPlanRepository.js';
import { voiceRepository as defaultVoiceRepo } from '../../repositories/voiceRepository.js';
import { buildInitialInterviewState } from './conversationStateService.js';
import { createOutboundCall as defaultCreateOutboundCall } from './twilioService.js';

function makeId(prefix) {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

export function createInterviewSessionService({
  campaignRepo = defaultCampaignRepo,
  interviewPlanRepo = defaultInterviewPlanRepo,
  voiceRepo = defaultVoiceRepo,
  placeCall = defaultCreateOutboundCall,
} = {}) {
  /**
   * CRITICAL SAFETY RULE:
   * Persists the interview session and its frozen approved plan snapshot BEFORE initiating
   * the outbound Twilio call. If persistence fails, the call is NOT placed.
   */
  async function startConsentedInterviewCall({
    campaignId,
    participantId,
    toPhoneNumber,
    participantName,
    explicitParticipantConsent,
  }) {
    if (explicitParticipantConsent !== true) {
      const err = new Error('Explicit participant consent is required before placing an outbound call.');
      err.status = 400;
      throw err;
    }

    const campaign = await campaignRepo.findById(campaignId);
    if (!campaign) {
      const err = new Error(`Campaign "${campaignId}" not found.`);
      err.status = 404;
      throw err;
    }

    const interviewPlan = await interviewPlanRepo.findById(campaign.interviewPlanId);
    if (!interviewPlan || interviewPlan.status !== 'approved') {
      const err = new Error('Campaign must reference an existing APPROVED interview plan before calling.');
      err.status = 409;
      throw err;
    }

    let resolvedParticipantId = participantId || null;
    if (!resolvedParticipantId) {
      const participant = await campaignRepo.saveParticipant({
        participantId: makeId('part'),
        campaignId: campaign.campaignId,
        displayName: participantName || null,
        phoneE164: toPhoneNumber,
        segment: campaign.targetSegment,
        eligibilityStatus: 'eligible',
        optedOut: false,
      });
      resolvedParticipantId = participant.participant_id;
    } else {
      const existingPart = await campaignRepo.findParticipantById(resolvedParticipantId);
      if (existingPart?.opted_out) {
        const err = new Error('Participant has opted out and cannot be called.');
        err.status = 409;
        throw err;
      }
    }

    const interviewId = makeId('int');
    const stateSnapshot = buildInitialInterviewState({
      campaign,
      interviewPlan,
      interviewId,
      participantProfile: { name: participantName || undefined, participantId: resolvedParticipantId },
    });

    // Step 1: Persist interview session + frozen plan snapshot FIRST.
    // If this throws PersistenceError, NO outbound call is placed!
    const initialSession = {
      interviewId,
      campaignId: campaign.campaignId,
      participantId: resolvedParticipantId,
      interviewPlanId: interviewPlan.planId,
      interviewPlanVersion: interviewPlan.version,
      callSid: null,
      status: 'initiating',
      completionReason: null,
      startedAt: null,
      endedAt: null,
      durationSeconds: null,
      stateSnapshot,
    };
    await voiceRepo.saveInterview(initialSession);

    // Step 2: Only after durable persistence succeeds, initiate the outbound call.
    let callResult;
    try {
      callResult = await placeCall({ interviewId, toPhoneNumber });
    } catch (callErr) {
      // Reflect failed call initiation honestly in DB
      await voiceRepo.saveInterview({
        ...initialSession,
        status: 'failed',
        completionReason: `call_initiation_failed: ${callErr.message}`,
      });
      throw callErr;
    }

    // Step 3: Record CallSid & initiated status
    const updatedSession = {
      ...initialSession,
      callSid: callResult.callSid,
      status: callResult.status || 'initiated',
    };
    await voiceRepo.saveInterview(updatedSession);

    return {
      interviewId,
      callSid: callResult.callSid,
      status: updatedSession.status,
      interviewPlanId: interviewPlan.planId,
      interviewPlanVersion: interviewPlan.version,
      persistence_status: 'SAVED',
    };
  }

  async function loadSessionWithTranscript(interviewId) {
    const session = await voiceRepo.findInterviewById(interviewId);
    if (!session) return null;
    const [turns, evidence] = await Promise.all([
      voiceRepo.listTurns(interviewId),
      voiceRepo.listEvidence(interviewId),
    ]);
    return {
      interviewId: session.interview_id,
      campaignId: session.campaign_id,
      participantId: session.participant_id,
      interviewPlanId: session.interview_plan_id,
      interviewPlanVersion: session.interview_plan_version,
      callSid: session.call_sid,
      status: session.status,
      completionReason: session.completion_reason,
      startedAt: session.started_at,
      endedAt: session.ended_at,
      durationSeconds: session.duration_seconds,
      consent: session.state_snapshot?.consent || null,
      learningObjectives: session.state_snapshot?.learningObjectives || [],
      turns,
      evidence,
    };
  }

  return { startConsentedInterviewCall, loadSessionWithTranscript };
}

export const interviewSessionService = createInterviewSessionService();

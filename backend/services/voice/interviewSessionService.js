import crypto from 'node:crypto';
import { campaignRepository as defaultCampaignRepo } from '../../repositories/campaignRepository.js';
import { interviewPlanRepository as defaultInterviewPlanRepo } from '../../repositories/interviewPlanRepository.js';
import { voiceRepository as defaultVoiceRepo } from '../../repositories/voiceRepository.js';
import { buildInitialInterviewState } from './conversationStateService.js';
import {
  createOutboundCall as defaultCreateOutboundCall,
  isPhoneAllowlisted,
  maskPhoneNumber,
} from './twilioService.js';

function makeId(prefix) {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

const E164_REGEX = /^\+[1-9]\d{6,14}$/;
const ELIGIBLE_CAMPAIGN_STATUSES = new Set(['active', 'ready_for_pilot']);

/**
 * Validates whether `now` falls within a campaign's configured callingSchedule window.
 * Supports explicit UTC windows like "09:00-17:00 UTC" or "09:00-17:00".
 * Free-text schedules without explicit HH:MM-HH:MM allow calling (and can be enforced manually).
 */
export function isWithinCallingWindow(callingSchedule, now = new Date()) {
  const raw = String(callingSchedule || '').trim();
  if (!raw) return { allowed: true, reason: 'no_schedule_restriction' };

  const match = raw.match(/(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})/);
  if (!match) return { allowed: true, reason: 'non_numeric_schedule' };

  const startMin = Number(match[1]) * 60 + Number(match[2]);
  const endMin = Number(match[3]) * 60 + Number(match[4]);
  const useUtc = /\bUTC\b/i.test(raw);
  const currentMin = useUtc
    ? now.getUTCHours() * 60 + now.getUTCMinutes()
    : now.getHours() * 60 + now.getMinutes();

  if (currentMin >= startMin && currentMin <= endMin) {
    return { allowed: true, reason: 'within_window' };
  }
  return {
    allowed: false,
    reason: `outside_calling_window (${raw})`,
  };
}

export function createInterviewSessionService({
  campaignRepo = defaultCampaignRepo,
  interviewPlanRepo = defaultInterviewPlanRepo,
  voiceRepo = defaultVoiceRepo,
  placeCall = defaultCreateOutboundCall,
  allowlistEnv = undefined,
  testModeEnv = undefined,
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
    contactConsent,
    explicitParticipantConsent,
    ownerUserId = null,
    idempotencyKey = null,
    now = new Date(),
  }) {
    // 1. Structured contact consent proof is mandatory (bare boolean is NOT sufficient proof).
    if (
      !contactConsent ||
      contactConsent.granted !== true ||
      !String(contactConsent.consentSource || '').trim() ||
      !String(contactConsent.purpose || '').trim() ||
      !String(contactConsent.wordingShown || '').trim()
    ) {
      const msg =
        explicitParticipantConsent === true
          ? 'Structured contactConsent proof (consentSource, purpose, wordingShown, granted: true) is required. A bare boolean is not sufficient proof.'
          : 'Explicit structured contactConsent proof is required before placing an outbound call.';
      const err = new Error(msg);
      err.status = 400;
      err.code = 'MISSING_CONTACT_CONSENT';
      throw err;
    }

    // 2. Valid E.164 phone number check
    const normalizedPhone = String(toPhoneNumber || '').trim();
    if (!E164_REGEX.test(normalizedPhone)) {
      const err = new Error('Participant phone number must be valid E.164 format (e.g. +14155550123).');
      err.status = 400;
      err.code = 'INVALID_PHONE_NUMBER';
      throw err;
    }

    // 3. Test-mode phone allowlist check (never dial arbitrary numbers in test mode)
    const allowCheck = isPhoneAllowlisted(normalizedPhone, {
      allowlistEnv: allowlistEnv !== undefined ? allowlistEnv : process.env.VOICE_TEST_ALLOWLIST,
      testModeEnv: testModeEnv !== undefined ? testModeEnv : process.env.VOICE_TEST_MODE,
    });
    if (!allowCheck.allowed) {
      const err = new Error(
        `Outbound call blocked for ${maskPhoneNumber(normalizedPhone)}: ${allowCheck.reason}. Add the number to VOICE_TEST_ALLOWLIST for pilot testing.`
      );
      err.status = 403;
      err.code = 'PHONE_NOT_ALLOWLISTED';
      throw err;
    }

    // 4. Duplicate call prevention via idempotencyKey
    if (idempotencyKey && typeof voiceRepo.findInterviewByIdempotencyKey === 'function') {
      const existing = await voiceRepo.findInterviewByIdempotencyKey(idempotencyKey);
      if (existing) {
        return {
          interviewId: existing.interview_id,
          callSid: existing.call_sid,
          status: existing.status,
          interviewPlanId: existing.interview_plan_id,
          interviewPlanVersion: existing.interview_plan_version,
          duplicate: true,
          persistence_status: 'SAVED',
        };
      }
    }

    // 5. Campaign lookup, owner check, status check, and calling window check
    const campaign = await campaignRepo.findById(campaignId);
    if (!campaign) {
      const err = new Error(`Campaign "${campaignId}" not found.`);
      err.status = 404;
      throw err;
    }

    const campaignOwnerId = campaign.ownerUserId || campaign.userId || campaign.user_id || null;
    if (ownerUserId && campaignOwnerId && String(campaignOwnerId) !== String(ownerUserId)) {
      const err = new Error('Forbidden: you do not own this campaign.');
      err.status = 403;
      err.code = 'FORBIDDEN_CAMPAIGN_OWNER';
      throw err;
    }

    if (campaign.status && !ELIGIBLE_CAMPAIGN_STATUSES.has(campaign.status)) {
      const err = new Error(
        `Campaign must be active or ready_for_pilot before calling (current status: "${campaign.status}").`
      );
      err.status = 409;
      err.code = 'CAMPAIGN_NOT_ACTIVE';
      throw err;
    }

    const windowCheck = isWithinCallingWindow(campaign.callingSchedule, now);
    if (!windowCheck.allowed) {
      const err = new Error(`Cannot place outbound call: ${windowCheck.reason}.`);
      err.status = 409;
      err.code = 'OUTSIDE_CALLING_WINDOW';
      throw err;
    }

    // 6. Approved InterviewPlan check
    const interviewPlan = await interviewPlanRepo.findById(campaign.interviewPlanId);
    if (!interviewPlan || interviewPlan.status !== 'approved') {
      const err = new Error('Campaign must reference an existing APPROVED interview plan before calling.');
      err.status = 409;
      err.code = 'PLAN_NOT_APPROVED';
      throw err;
    }

    // 7. Participant eligibility & suppression check
    let resolvedParticipantId = participantId || null;
    if (!resolvedParticipantId) {
      const participant = await campaignRepo.saveParticipant({
        participantId: makeId('part'),
        campaignId: campaign.campaignId,
        displayName: participantName || null,
        phoneE164: normalizedPhone,
        segment: campaign.targetSegment,
        eligibilityStatus: 'eligible',
        optedOut: false,
      });
      resolvedParticipantId = participant.participant_id;
    } else {
      const existingPart = await campaignRepo.findParticipantById(resolvedParticipantId);
      if (!existingPart) {
        const err = new Error(`Participant "${resolvedParticipantId}" not found.`);
        err.status = 404;
        throw err;
      }
      if (existingPart.opted_out) {
        const err = new Error('Participant has opted out / been suppressed and cannot be called.');
        err.status = 409;
        err.code = 'PARTICIPANT_OPTED_OUT';
        throw err;
      }
      if (existingPart.eligibility_status === 'ineligible' || existingPart.eligibility_status === 'suppressed') {
        const err = new Error(`Participant is not eligible to be called (${existingPart.eligibility_status}).`);
        err.status = 409;
        err.code = 'PARTICIPANT_INELIGIBLE';
        throw err;
      }
    }

    const interviewId = makeId('int');
    const stateSnapshot = buildInitialInterviewState({
      campaign,
      interviewPlan,
      interviewId,
      participantProfile: { name: participantName || undefined, participantId: resolvedParticipantId },
      idempotencyKey,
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

    // Step 1b: Persist structured contact consent proof in consent_records
    if (typeof voiceRepo.saveConsentRecord === 'function') {
      await voiceRepo.saveConsentRecord({
        projectId: campaign.projectId || null,
        participantId: resolvedParticipantId,
        interviewId,
        consentType: 'contact',
        granted: true,
        consentSource: contactConsent.consentSource,
        purpose: contactConsent.purpose,
        wordingShown: contactConsent.wordingShown,
        grantedAt: contactConsent.grantedAt || now.toISOString(),
        recordedBy: ownerUserId || null,
      });
    }

    // Step 2: Only after durable persistence succeeds, initiate the outbound call.
    let callResult;
    try {
      callResult = await placeCall({ interviewId, toPhoneNumber: normalizedPhone });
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
      duplicate: false,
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

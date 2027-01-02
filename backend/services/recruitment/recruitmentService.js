import crypto from 'node:crypto';
import { campaignRepository as defaultCampaignRepo } from '../../repositories/campaignRepository.js';
import { interviewPlanRepository as defaultInterviewPlanRepo } from '../../repositories/interviewPlanRepository.js';
import { recruitmentRepository as defaultRecruitmentRepo } from '../../repositories/recruitmentRepository.js';
import {
  RecruitmentBriefSchema,
  PublicOptInSubmissionSchema,
  ParticipantUpdateSchema,
  ManualParticipantSchema,
} from './recruitmentSchemas.js';

function makeId(prefix) {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

function makeShareToken() {
  return crypto.randomBytes(18).toString('base64url');
}

const DEFAULT_PRIVACY_NOTICE =
  'This research interview is conducted by an AI interviewer from ConsultIt to understand real-world workflows and decision-making. Live speech transcription is used during the voice call to process your responses. Your contact permission, research participation consent, and optional audio recording permission are tracked separately. Declining audio recording does NOT exclude you from the interview. You may withdraw your consent and stop at any time.';

/**
 * Deterministic screening & eligibility engine.
 * Evaluates participant answers against brief screening rules.
 */
export function evaluateScreeningEligibility(brief, answers = {}) {
  const issues = [];
  let answeredCount = 0;

  for (const q of brief.screeningQuestions || []) {
    const raw = answers[q.questionId];
    const value = String(raw ?? '').trim();
    if (!value) {
      if (q.required) issues.push(`Missing required screening answer: ${q.questionId}`);
      continue;
    }
    answeredCount += 1;

    if (q.disqualifiesOnMismatch && q.expectedAnswer) {
      if (value.toLowerCase() !== String(q.expectedAnswer).trim().toLowerCase()) {
        issues.push(`Did not meet eligibility criterion: "${q.prompt}"`);
      }
    }
  }

  const disqualified = issues.some((m) => m.startsWith('Did not meet eligibility criterion'));
  const complete = issues.filter((m) => m.startsWith('Missing required')).length === 0;

  if (disqualified) {
    return {
      eligibilityStatus: 'ineligible',
      recruitmentStatus: 'rejected',
      screeningNotes: issues.join('; '),
      answeredCount,
    };
  }

  if (complete) {
    return {
      eligibilityStatus: 'eligible',
      recruitmentStatus: 'screened',
      screeningNotes: 'All required screening criteria passed. Ready for consultant approval.',
      answeredCount,
    };
  }

  return {
    eligibilityStatus: 'pending',
    recruitmentStatus: 'recruited',
    screeningNotes: issues.join('; '),
    answeredCount,
  };
}

/**
 * Builds default segment quotas from an approved InterviewPlan + Campaign.
 * Clearly marked as planning assumptions, not availability evidence.
 */
function buildDefaultQuotas(campaign, interviewPlan) {
  const targetTotal = Math.max(1, Number(campaign.targetSampleSize) || 5);
  const segments = interviewPlan?.participantSegments?.length
    ? interviewPlan.participantSegments
    : [{ description: campaign.targetSegment || 'Target participant' }];

  const base = Math.floor(targetTotal / segments.length);
  let remainder = targetTotal % segments.length;

  return segments.map((seg) => {
    const name = typeof seg === 'string' ? seg : seg.description || seg.label || seg.segment || 'Target participant';
    const count = Math.max(1, base + (remainder > 0 ? 1 : 0));
    if (remainder > 0) remainder -= 1;
    return {
      segment: name,
      targetCount: count,
      description: typeof seg === 'object' ? seg.rationale || seg.role || '' : '',
    };
  });
}

function buildDefaultScreeningQuestions(campaign, interviewPlan) {
  const segmentLabel = campaign.targetSegment || 'the target industry';
  const duration = Number(interviewPlan?.durationMinutes || campaign.durationMinutes) || 15;
  return [
    {
      questionId: 'sq_industry',
      prompt: `Do you currently work in or actively evaluate solutions for ${segmentLabel}?`,
      type: 'yes_no',
      options: ['yes', 'no'],
      required: true,
      expectedAnswer: 'yes',
      disqualifiesOnMismatch: true,
    },
    {
      questionId: 'sq_role',
      prompt: 'What is your current role and primary operational responsibility?',
      type: 'text',
      options: [],
      required: true,
      disqualifiesOnMismatch: false,
    },
    {
      questionId: 'sq_decision',
      prompt: 'Are you directly involved in workflows, tool selection, or outsourcing decisions in this area?',
      type: 'yes_no',
      options: ['yes', 'no'],
      required: true,
      expectedAnswer: 'yes',
      disqualifiesOnMismatch: true,
    },
    {
      questionId: 'sq_willing',
      prompt: `Would you be willing to participate in a ${duration}-minute AI-assisted research interview?`,
      type: 'yes_no',
      options: ['yes', 'no'],
      required: true,
      expectedAnswer: 'yes',
      disqualifiesOnMismatch: true,
    },
  ];
}

export function createRecruitmentService({
  campaignRepo = defaultCampaignRepo,
  interviewPlanRepo = defaultInterviewPlanRepo,
  recruitmentRepo = defaultRecruitmentRepo,
} = {}) {
  /**
   * Creates or retrieves the Recruitment Brief for a campaign.
   * Reuses the frozen approved InterviewPlan segments & duration.
   */
  async function generateOrGetBrief(campaignId, { regenerate = false, overrides = {} } = {}) {
    const campaign = await campaignRepo.findById(campaignId);
    if (!campaign) {
      const err = new Error(`Campaign "${campaignId}" not found.`);
      err.status = 404;
      throw err;
    }

    const existing = await recruitmentRepo.findBriefByCampaignId(campaignId);
    if (existing && !regenerate && !Object.keys(overrides).length) {
      return existing;
    }

    const interviewPlan = await interviewPlanRepo.findById(campaign.interviewPlanId);
    const now = new Date().toISOString();

    const objective =
      overrides.researchObjective ||
      interviewPlan?.learningObjectives?.map((o) => o.description).slice(0, 2).join(' ') ||
      `Understand workflows, bottlenecks, and decision drivers for ${campaign.targetSegment}.`;

    const brief = RecruitmentBriefSchema.parse({
      briefId: existing?.briefId || makeId('rbrief'),
      campaignId: campaign.campaignId,
      projectId: campaign.projectId || null,
      researchObjective: objective,
      segmentQuotas: overrides.segmentQuotas || existing?.segmentQuotas || buildDefaultQuotas(campaign, interviewPlan),
      screeningQuestions:
        overrides.screeningQuestions || existing?.screeningQuestions || buildDefaultScreeningQuestions(campaign, interviewPlan),
      recruitmentChannels:
        overrides.recruitmentChannels ||
        existing?.recruitmentChannels || [
          'Shareable opt-in recruitment link',
          'Direct LinkedIn outreach',
          'Warm referrals & industry networks',
          'Manual pilot contacts',
        ],
      privacyNotice: overrides.privacyNotice || existing?.privacyNotice || DEFAULT_PRIVACY_NOTICE,
      shareToken: existing?.shareToken || makeShareToken(),
      isActive: overrides.isActive !== undefined ? Boolean(overrides.isActive) : true,
      isPlanningAssumption: true,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    });

    return recruitmentRepo.saveBrief(brief);
  }

  /**
   * Public read-only view of a recruitment brief by opaque shareToken.
   * Exposes NO consultant emails, NO internal project/report data, and NO other participants.
   */
  async function getPublicBriefByToken(shareToken) {
    const token = String(shareToken || '').trim();
    if (!token) {
      const err = new Error('Recruitment link token is required.');
      err.status = 400;
      throw err;
    }

    const brief = await recruitmentRepo.findBriefByShareToken(token);
    if (!brief || !brief.isActive) {
      const err = new Error('This recruitment link is invalid or no longer accepting responses.');
      err.status = 404;
      throw err;
    }

    const campaign = await campaignRepo.findById(brief.campaignId);
    return {
      briefId: brief.briefId,
      campaignName: campaign?.name || 'ConsultIt Research Study',
      durationMinutes: campaign?.durationMinutes || 15,
      interviewMethod: campaign?.interviewMethod || 'ai_phone_interview',
      callingSchedule: campaign?.callingSchedule || '',
      researchObjective: brief.researchObjective,
      segments: brief.segmentQuotas.map((q) => q.segment),
      screeningQuestions: brief.screeningQuestions.map(({ questionId, prompt, type, options, required }) => ({
        questionId,
        prompt,
        type,
        options,
        required,
      })),
      privacyNotice: brief.privacyNotice,
    };
  }

  /**
   * Handles a participant submitting the shareable opt-in recruitment form.
   * Tracks contact, research, and recording permissions SEPARATELY.
   */
  async function submitPublicOptIn(shareToken, rawPayload) {
    const brief = await recruitmentRepo.findBriefByShareToken(String(shareToken || '').trim());
    if (!brief || !brief.isActive) {
      const err = new Error('This recruitment link is invalid or no longer accepting responses.');
      err.status = 404;
      throw err;
    }

    const parsed = PublicOptInSubmissionSchema.safeParse(rawPayload || {});
    if (!parsed.success) {
      const err = new Error(parsed.error.issues[0]?.message || 'Invalid recruitment submission.');
      err.status = 400;
      err.issues = parsed.error.issues;
      throw err;
    }

    const data = parsed.data;
    const screening = evaluateScreeningEligibility(brief, data.screeningAnswers);

    // Declining research participation sets optedOut=true,
    // whereas declining audio recording does NOT opt them out of the interview!
    const optedOut = data.researchConsentPreference === 'declined';
    const finalStatus = optedOut ? 'rejected' : screening.recruitmentStatus;
    const nowIso = new Date().toISOString();
    const participantId = makeId('part');

    const saved = await recruitmentRepo.upsertParticipant({
      participantId,
      campaignId: brief.campaignId,
      displayName: data.displayName.trim(),
      email: data.email || null,
      phoneE164: data.phoneE164.trim(),
      roleTitle: data.roleTitle.trim(),
      company: data.company?.trim() || null,
      geography: data.geography.trim(),
      segment: data.segment.trim(),
      recruitmentSource: 'shareable_link',
      recruitmentStatus: finalStatus,
      eligibilityStatus: optedOut ? 'suppressed' : screening.eligibilityStatus,
      screeningAnswers: data.screeningAnswers,
      screeningNotes: optedOut
        ? 'Participant declined research participation.'
        : screening.screeningNotes,
      contactConsentStatus: 'granted',
      researchConsentStatus: data.researchConsentPreference,
      recordingConsentStatus: data.recordingConsentPreference,
      availability: data.availability.trim(),
      scheduledAt: data.scheduledAt || null,
      optedOut,
    });

    // Record 3 SEPARATE audit entries in public.consent_records
    if (typeof recruitmentRepo.recordConsentAudit === 'function') {
      await recruitmentRepo.recordConsentAudit({
        projectId: brief.projectId || null,
        participantId,
        consentType: 'contact',
        granted: true,
        consentSource: 'shareable_recruitment_form',
        purpose: 'Contact participant to schedule and conduct research interview',
        wordingShown: 'I agree to be contacted regarding this research interview.',
        grantedAt: nowIso,
      });
      await recruitmentRepo.recordConsentAudit({
        projectId: brief.projectId || null,
        participantId,
        consentType: 'research',
        granted: data.researchConsentPreference === 'granted',
        consentSource: 'shareable_recruitment_form',
        purpose: 'Participate in AI-assisted research interview with live speech transcription',
        wordingShown: brief.privacyNotice,
        grantedAt: nowIso,
        revokedAt: data.researchConsentPreference === 'declined' ? nowIso : null,
      });
      await recruitmentRepo.recordConsentAudit({
        projectId: brief.projectId || null,
        participantId,
        consentType: 'recording',
        granted: data.recordingConsentPreference === 'granted',
        consentSource: 'shareable_recruitment_form',
        purpose: 'Optional audio recording for quality assurance',
        wordingShown:
          'Separately, may we save an audio recording of the call? Declining audio recording does not decline the interview; live speech transcription is still used during the call.',
        grantedAt: nowIso,
        revokedAt: data.recordingConsentPreference === 'declined' ? nowIso : null,
      });
    }

    return {
      participantId: saved.participantId,
      recruitmentStatus: saved.recruitmentStatus,
      eligibilityStatus: saved.eligibilityStatus,
      contactConsentStatus: saved.contactConsentStatus,
      researchConsentStatus: saved.researchConsentStatus,
      recordingConsentStatus: saved.recordingConsentStatus,
      confirmationMessage: optedOut
        ? 'Thank you for letting us know. We have recorded that you do not wish to participate.'
        : 'Thank you for opting in! Your screening responses and preferred call time have been received.',
    };
  }

  /**
   * Adds a participant manually (e.g. referral or LinkedIn outreach).
   */
  async function addManualParticipant(campaignId, rawPayload) {
    const campaign = await campaignRepo.findById(campaignId);
    if (!campaign) {
      const err = new Error(`Campaign "${campaignId}" not found.`);
      err.status = 404;
      throw err;
    }
    const parsed = ManualParticipantSchema.safeParse(rawPayload || {});
    if (!parsed.success) {
      const err = new Error(parsed.error.issues[0]?.message || 'Invalid participant data.');
      err.status = 400;
      throw err;
    }
    const d = parsed.data;
    return recruitmentRepo.upsertParticipant({
      participantId: makeId('part'),
      campaignId,
      displayName: d.displayName.trim(),
      email: d.email || null,
      phoneE164: d.phoneE164 || null,
      roleTitle: d.roleTitle || null,
      company: d.company || null,
      geography: d.geography || null,
      segment: d.segment || campaign.targetSegment,
      recruitmentSource: d.recruitmentSource || 'manual_pilot',
      recruitmentStatus: 'recruited',
      eligibilityStatus: 'pending',
      screeningAnswers: {},
      contactConsentStatus: d.contactConsentStatus,
      researchConsentStatus: d.researchConsentStatus,
      recordingConsentStatus: d.recordingConsentStatus,
      availability: d.availability || null,
      notes: d.notes || null,
      optedOut: d.researchConsentStatus === 'declined' || d.researchConsentStatus === 'revoked',
    });
  }

  /**
   * Updates participant recruitment/approval/scheduling/consent status from the dashboard.
   */
  async function updateParticipant(campaignId, participantId, rawUpdates) {
    const existing = await recruitmentRepo.findParticipantById(participantId);
    if (!existing || existing.campaign_id && existing.campaign_id !== campaignId) {
      if (!existing || (existing.campaignId && existing.campaignId !== campaignId)) {
        const err = new Error(`Participant "${participantId}" not found in campaign "${campaignId}".`);
        err.status = 404;
        throw err;
      }
    }

    const parsed = ParticipantUpdateSchema.safeParse(rawUpdates || {});
    if (!parsed.success) {
      const err = new Error(parsed.error.issues[0]?.message || 'Invalid participant update.');
      err.status = 400;
      throw err;
    }

    const u = parsed.data;
    const optedOut =
      u.optedOut !== undefined
        ? u.optedOut
        : u.researchConsentStatus === 'declined' || u.researchConsentStatus === 'revoked'
        ? true
        : existing.optedOut;

    return recruitmentRepo.upsertParticipant({
      ...existing,
      recruitmentStatus: u.recruitmentStatus ?? existing.recruitmentStatus,
      eligibilityStatus: u.eligibilityStatus ?? existing.eligibilityStatus,
      contactConsentStatus: u.contactConsentStatus ?? existing.contactConsentStatus,
      researchConsentStatus: u.researchConsentStatus ?? existing.researchConsentStatus,
      recordingConsentStatus: u.recordingConsentStatus ?? existing.recordingConsentStatus,
      availability: u.availability ?? existing.availability,
      scheduledAt: u.scheduledAt !== undefined ? u.scheduledAt : existing.scheduledAt,
      screeningNotes: u.screeningNotes ?? existing.screeningNotes,
      notes: u.notes ?? existing.notes,
      optedOut,
    });
  }

  /**
   * Consultant Recruitment Dashboard payload:
   * funnel counts, segment quota progress, brief summary, and participants with interview counts.
   */
  async function getRecruitmentDashboard(campaignId) {
    const brief = await generateOrGetBrief(campaignId);
    const [participants, interviewMap] = await Promise.all([
      recruitmentRepo.listParticipantsByCampaign(campaignId),
      typeof recruitmentRepo.countInterviewsByParticipant === 'function'
        ? recruitmentRepo.countInterviewsByParticipant(campaignId)
        : Promise.resolve({}),
    ]);

    const funnel = {
      recruited: 0,
      screened: 0,
      approved: 0,
      scheduled: 0,
      interviewed: 0,
      rejected: 0,
    };

    const segmentCounts = {};
    const enrichedParticipants = participants.map((p) => {
      const history = interviewMap[p.participantId] || [];
      const hasCompleted = history.some((i) => i.status === 'completed');
      const effectiveStatus = hasCompleted ? 'interviewed' : p.recruitmentStatus || 'recruited';

      if (effectiveStatus in funnel) funnel[effectiveStatus] += 1;
      else funnel.recruited += 1;

      const segKey = p.segment || 'Unassigned';
      segmentCounts[segKey] = (segmentCounts[segKey] || 0) + (effectiveStatus === 'rejected' ? 0 : 1);

      return {
        ...p,
        effectiveStatus,
        interviewHistory: history,
        interviewCount: history.length,
      };
    });

    const quotaProgress = (brief.segmentQuotas || []).map((q) => ({
      ...q,
      recruitedCount: segmentCounts[q.segment] || 0,
    }));

    return {
      brief,
      funnel,
      totalParticipants: enrichedParticipants.length,
      quotaProgress,
      participants: enrichedParticipants,
    };
  }

  return {
    generateOrGetBrief,
    getPublicBriefByToken,
    submitPublicOptIn,
    addManualParticipant,
    updateParticipant,
    getRecruitmentDashboard,
  };
}

export const recruitmentService = createRecruitmentService();

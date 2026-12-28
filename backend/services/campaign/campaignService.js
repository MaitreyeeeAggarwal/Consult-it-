import crypto from 'node:crypto';
import { getInterviewPlan } from '../interviewDesigner/interviewDesignerService.js';
import { CampaignSchema } from './campaignSchemas.js';
import { campaignRepository } from '../../repositories/campaignRepository.js';

function makeId(prefix) {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

/**
 * Creates a pilot Campaign from a frozen, APPROVED InterviewPlan.
 * Rejects draft/archived plans so launched campaigns never compare inconsistent guides.
 * Persists durably to Supabase; throws PersistenceError if DB write fails.
 */
export async function createCampaign({
  interviewPlanId,
  name,
  targetSegment,
  targetSampleSize = 5,
  interviewMethod = 'ai_phone_interview',
  callingSchedule = '',
  checklist = {},
}) {
  const plan = await getInterviewPlan(interviewPlanId);
  if (!plan) {
    const err = new Error(`Interview plan "${interviewPlanId}" not found.`);
    err.status = 404;
    throw err;
  }
  if (plan.status !== 'approved') {
    const err = new Error(
      `Cannot create campaign from interview plan in "${plan.status}" status. Approve and freeze the plan first.`
    );
    err.status = 409;
    throw err;
  }

  const now = new Date().toISOString();
  const normalizedChecklist = {
    recruitmentMethod: checklist.recruitmentMethod || 'manual_pilot',
    eligibilityConfirmed: Boolean(checklist.eligibilityConfirmed),
    consentAndAiDisclosureReady: checklist.consentAndAiDisclosureReady !== false,
    recordingPermissionConfigured: checklist.recordingPermissionConfigured !== false,
    callingScheduleDefined: Boolean(checklist.callingScheduleDefined || String(callingSchedule || '').trim()),
  };

  const isReady =
    normalizedChecklist.eligibilityConfirmed &&
    normalizedChecklist.consentAndAiDisclosureReady &&
    normalizedChecklist.recordingPermissionConfigured &&
    normalizedChecklist.callingScheduleDefined;

  const campaign = CampaignSchema.parse({
    campaignId: makeId('camp'),
    projectId: plan.projectId,
    researchPlanId: plan.researchPlanId,
    interviewPlanId: plan.planId,
    interviewPlanVersion: plan.version,
    name: String(name || 'Customer Workflow Discovery Pilot').trim(),
    targetSegment: String(
      targetSegment || plan.participantSegments?.[0]?.description || 'Target segment'
    ).trim(),
    targetSampleSize: Number(targetSampleSize) || 5,
    durationMinutes: plan.durationMinutes,
    interviewMethod,
    callingSchedule: String(callingSchedule || '').trim(),
    status: isReady ? 'ready_for_pilot' : 'draft',
    isIllustrativeOrPilot: true,
    checklist: normalizedChecklist,
    createdAt: now,
    updatedAt: now,
  });

  await campaignRepository.save(campaign);
  return { ...campaign, persistence_status: 'SAVED' };
}

export async function getCampaign(campaignId) {
  return campaignRepository.findById(campaignId);
}

export async function listCampaigns() {
  return campaignRepository.list();
}

export async function addCampaignParticipant({
  campaignId,
  displayName,
  phoneE164,
  segment,
  eligibilityStatus = 'eligible',
  optedOut = false,
}) {
  const campaign = await campaignRepository.findById(campaignId);
  if (!campaign) {
    const err = new Error(`Campaign "${campaignId}" not found.`);
    err.status = 404;
    throw err;
  }

  return campaignRepository.saveParticipant({
    participantId: makeId('part'),
    campaignId,
    displayName: displayName ? String(displayName).trim() : null,
    phoneE164: phoneE164 ? String(phoneE164).trim() : null,
    segment: segment ? String(segment).trim() : campaign.targetSegment,
    eligibilityStatus,
    optedOut,
  });
}

export async function listCampaignParticipants(campaignId) {
  return campaignRepository.listParticipants(campaignId);
}

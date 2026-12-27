import crypto from 'node:crypto';
import { getInterviewPlan } from '../interviewDesigner/interviewDesignerService.js';
import { CampaignSchema } from './campaignSchemas.js';

const campaignsStore = new Map();

function makeId(prefix) {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

/**
 * Creates a pilot Campaign from a frozen, APPROVED InterviewPlan.
 * Rejects draft/archived plans so launched campaigns never compare inconsistent guides.
 */
export function createCampaign({
  interviewPlanId,
  name,
  targetSegment,
  targetSampleSize = 5,
  interviewMethod = 'ai_phone_interview',
  callingSchedule = '',
  checklist = {},
}) {
  const plan = getInterviewPlan(interviewPlanId);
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

  campaignsStore.set(campaign.campaignId, campaign);
  return campaign;
}

export function getCampaign(campaignId) {
  return campaignsStore.get(campaignId) || null;
}

export function listCampaigns() {
  return Array.from(campaignsStore.values()).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
}

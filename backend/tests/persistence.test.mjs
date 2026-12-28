import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { supabase } from '../config/db.js';
import { createResearchPlanRepository } from '../repositories/researchPlanRepository.js';
import { createInterviewPlanRepository } from '../repositories/interviewPlanRepository.js';
import { createCampaignRepository } from '../repositories/campaignRepository.js';
import { PersistenceError } from '../repositories/persistenceUtils.js';

const suffix = crypto.randomBytes(4).toString('hex');
const projectId = `proj_ptest_${suffix}`;
const researchPlanId = `rplan_ptest_${suffix}`;
const interviewPlanId = `iplan_ptest_${suffix}`;
const campaignId = `camp_ptest_${suffix}`;
const now = new Date().toISOString();

const sampleBlueprint = {
  planId: researchPlanId,
  projectId,
  version: 1,
  sourceDossierId: 'dossier_test',
  brief: {
    projectId,
    objective: 'Persistence smoke test objective',
    decisionToInform: 'Verify Supabase durability across restarts',
    targetAudience: [
      {
        segmentId: 'seg-1',
        description: 'Independent strategy consultants',
        geography: 'Global',
        inclusionCriteria: [],
        exclusionCriteria: [],
      },
    ],
    constraints: {
      maxInterviewDurationMinutes: 15,
      desiredParticipantCount: 5,
    },
    researchMode: 'mixed',
  },
  evidenceInventory: [],
  evidenceAssessment: {
    establishedCount: 0,
    provisionalCount: 0,
    conflictingCount: 0,
    unknownCount: 0,
    syntheticExcludedCount: 0,
    auditStatus: 'NOT_RUN',
    financialValidationStatus: 'NOT_RUN',
    notes: [],
  },
  hypotheses: [],
  informationGaps: [],
  learningObjectives: [],
  recommendedMethods: ['interview'],
  alreadyKnownSummary: [],
  createdAt: now,
  updatedAt: now,
};

const sampleInterviewPlan = {
  planId: interviewPlanId,
  researchPlanId,
  projectId,
  version: 1,
  status: 'draft',
  researchMode: 'mixed',
  learningObjectives: [{ objectiveId: 'obj-1', description: 'Verify workflow', priority: 9 }],
  participantSegments: [
    {
      segmentId: 'seg-1',
      description: 'Independent strategy consultants',
      screeningQuestions: ['Do you conduct client research?'],
      targetCount: 5,
    },
  ],
  interviewGuide: [
    {
      questionId: 'q-1',
      text: 'Walk me through your last research project.',
      phase: 'behaviour',
      learningObjectiveId: 'obj-1',
      questionType: 'behavioural',
      expectedEvidence: 'Actual workflow steps',
      priority: 9,
      isRequired: true,
      estimatedSeconds: 75,
      followUpStrategies: ['specific_example'],
      followUpPrompts: ['Which step took the most time?'],
      status: 'pending',
      evidence: [],
    },
  ],
  rejectedCandidates: [],
  durationMinutes: 15,
  estimatedTotalSeconds: 180,
  consentRequirements: { discloseAi: true, recordingConsent: true, allowOptOut: true },
  completionCriteria: {
    requiredObjectives: ['obj-1'],
    minUsefulEvidenceItems: 1,
    maxDurationMinutes: 15,
  },
  sourceDossierVersion: 'dossier_test:v1',
  createdAt: now,
  updatedAt: now,
};

const sampleCampaign = {
  campaignId,
  projectId,
  researchPlanId,
  interviewPlanId,
  interviewPlanVersion: 1,
  name: 'Persistence Smoke Test Campaign',
  targetSegment: 'Independent strategy consultants',
  targetSampleSize: 5,
  durationMinutes: 15,
  interviewMethod: 'ai_phone_interview',
  callingSchedule: 'Weekdays 10:00-12:00',
  status: 'ready_for_pilot',
  isIllustrativeOrPilot: true,
  checklist: {
    recruitmentMethod: 'manual_pilot',
    eligibilityConfirmed: true,
    consentAndAiDisclosureReady: true,
    recordingPermissionConfigured: true,
    callingScheduleDefined: true,
  },
  createdAt: now,
  updatedAt: now,
};

try {
  // Scenario 1: Create a research plan -> fresh repo instance (restart) -> still exists
  const rRepoWrite = createResearchPlanRepository();
  await rRepoWrite.save(sampleBlueprint);
  const rRepoAfterRestart = createResearchPlanRepository();
  const loadedBlueprint = await rRepoAfterRestart.findById(researchPlanId);
  assert.ok(loadedBlueprint, 'Research plan should persist across repository restart');
  assert.equal(loadedBlueprint.planId, researchPlanId);
  assert.equal(loadedBlueprint.brief.objective, 'Persistence smoke test objective');

  // Scenario 2: Approve an interview plan -> fresh repo instance -> approval persists
  const iRepoWrite = createInterviewPlanRepository();
  await iRepoWrite.save(sampleInterviewPlan);
  const approvedAt = new Date().toISOString();
  await iRepoWrite.save({ ...sampleInterviewPlan, status: 'approved', approvedAt, updatedAt: approvedAt });
  const iRepoAfterRestart = createInterviewPlanRepository();
  const loadedInterviewPlan = await iRepoAfterRestart.findById(interviewPlanId);
  assert.ok(loadedInterviewPlan, 'Interview plan should persist across restart');
  assert.equal(loadedInterviewPlan.status, 'approved');
  assert.ok(loadedInterviewPlan.approvedAt);

  // Scenario 3: Create a campaign -> fresh repo instance -> frozen plan reference remains intact
  const cRepoWrite = createCampaignRepository();
  await cRepoWrite.save(sampleCampaign);
  const cRepoAfterRestart = createCampaignRepository();
  const loadedCampaign = await cRepoAfterRestart.findById(campaignId);
  assert.ok(loadedCampaign, 'Campaign should persist across restart');
  assert.equal(loadedCampaign.interviewPlanId, interviewPlanId);
  assert.equal(loadedCampaign.interviewPlanVersion, 1);

  // Scenario 4: Simulate a database failure -> throws PersistenceError with FAILED status (never fakes success)
  const failingDb = {
    from() {
      return {
        upsert: async () => ({ error: { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 127.0.0.1:5432' } }),
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ error: { code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND broken.supabase.co' } }) }) }),
      };
    },
  };
  const failingCampaignRepo = createCampaignRepository({ db: failingDb, configured: true });
  await assert.rejects(
    () => failingCampaignRepo.save(sampleCampaign),
    (err) => {
      assert.ok(err instanceof PersistenceError);
      assert.equal(err.persistence_status, 'FAILED');
      assert.equal(err.toJSON().persistence_status, 'FAILED');
      assert.equal(err.status, 503);
      return true;
    }
  );

  // Scenario 4b: Unconfigured Supabase client also fails honestly
  const unconfiguredRepo = createResearchPlanRepository({ configured: false });
  await assert.rejects(
    () => unconfiguredRepo.findById(researchPlanId),
    (err) => {
      assert.ok(err instanceof PersistenceError);
      assert.equal(err.code, 'SUPABASE_NOT_CONFIGURED');
      assert.equal(err.persistence_status, 'FAILED');
      return true;
    }
  );

  console.log('ALL_4_PERSISTENCE_SCENARIOS_PASSED');
} finally {
  // Clean up test rows (cascades through project FK)
  await supabase.from('campaigns').delete().eq('campaign_id', campaignId);
  await supabase.from('interview_plans').delete().eq('plan_id', interviewPlanId);
  await supabase.from('research_plan_versions').delete().eq('plan_id', researchPlanId);
  await supabase.from('research_projects').delete().eq('id', projectId);
}

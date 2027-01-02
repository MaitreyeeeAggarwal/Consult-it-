import assert from 'node:assert/strict';
import {
  createRecruitmentService,
  evaluateScreeningEligibility,
} from '../services/recruitment/recruitmentService.js';

function createMemoryRecruitmentRepo() {
  const briefs = new Map();
  const participants = new Map();
  const consentAudits = [];

  return {
    briefs,
    participants,
    consentAudits,
    async saveBrief(brief) {
      briefs.set(brief.campaignId, brief);
      return brief;
    },
    async findBriefByCampaignId(campaignId) {
      return briefs.get(campaignId) || null;
    },
    async findBriefByShareToken(token) {
      for (const b of briefs.values()) {
        if (b.shareToken === token) return b;
      }
      return null;
    },
    async upsertParticipant(p) {
      const saved = { ...p };
      participants.set(p.participantId, saved);
      return saved;
    },
    async findParticipantById(id) {
      return participants.get(id) || null;
    },
    async listParticipantsByCampaign(campaignId) {
      return Array.from(participants.values()).filter((p) => p.campaignId === campaignId);
    },
    async countInterviewsByParticipant() {
      return {};
    },
    async recordConsentAudit(rec) {
      consentAudits.push(rec);
    },
  };
}

const sampleCampaign = {
  campaignId: 'camp_rec_1',
  projectId: 'proj_rec_1',
  interviewPlanId: 'iplan_rec_1',
  name: 'ProWrx Broker Outsourcing Discovery',
  targetSegment: 'Australian SME mortgage brokers',
  targetSampleSize: 5,
  durationMinutes: 15,
  interviewMethod: 'ai_phone_interview',
  callingSchedule: 'Weekdays 09:00-17:00 AEST',
};

const samplePlan = {
  planId: 'iplan_rec_1',
  version: 1,
  status: 'approved',
  durationMinutes: 15,
  participantSegments: [
    { description: 'Mortgage broker owners/principals' },
    { description: 'Accounting firm partners' },
  ],
  learningObjectives: [
    { objectiveId: 'obj-1', description: 'Understand outsourcing triggers and operational bottlenecks.' },
  ],
};

const repo = createMemoryRecruitmentRepo();
const svc = createRecruitmentService({
  campaignRepo: { findById: async (id) => (id === sampleCampaign.campaignId ? sampleCampaign : null) },
  interviewPlanRepo: { findById: async () => samplePlan },
  recruitmentRepo: repo,
});

// 1. Generate brief with planning-assumption quotas and opaque shareToken
const brief = await svc.generateOrGetBrief('camp_rec_1');
assert.equal(brief.isPlanningAssumption, true);
assert.ok(brief.shareToken.length >= 16);
assert.equal(brief.segmentQuotas.length, 2);
assert.equal(
  brief.segmentQuotas.reduce((sum, q) => sum + q.targetCount, 0),
  5
);
assert.ok(brief.privacyNotice.toLowerCase().includes('live speech transcription'));

// 2. Public brief view hides internal IDs/PII
const publicBrief = await svc.getPublicBriefByToken(brief.shareToken);
assert.equal(publicBrief.campaignName, sampleCampaign.name);
assert.equal(publicBrief.projectId, undefined);
await assert.rejects(() => svc.getPublicBriefByToken('invalid-token'), /invalid/i);

// 3. Screening eligibility engine — eligible vs disqualified
const eligibleRes = evaluateScreeningEligibility(brief, {
  sq_industry: 'yes',
  sq_role: 'Principal Broker',
  sq_decision: 'yes',
  sq_willing: 'yes',
});
assert.equal(eligibleRes.eligibilityStatus, 'eligible');
assert.equal(eligibleRes.recruitmentStatus, 'screened');

const rejectedRes = evaluateScreeningEligibility(brief, {
  sq_industry: 'no',
  sq_role: 'Student',
  sq_decision: 'no',
  sq_willing: 'yes',
});
assert.equal(rejectedRes.eligibilityStatus, 'ineligible');
assert.equal(rejectedRes.recruitmentStatus, 'rejected');

// 4. Separate consents: declining audio recording MUST NOT decline research participation
const optInNoRecording = await svc.submitPublicOptIn(brief.shareToken, {
  displayName: 'Alex Morgan',
  email: 'alex@brokerexample.com.au',
  phoneE164: '+61412345678',
  roleTitle: 'Mortgage Broker Principal',
  company: 'Harbour Lending',
  geography: 'Sydney, AU',
  segment: 'Mortgage broker owners/principals',
  screeningAnswers: {
    sq_industry: 'yes',
    sq_role: 'Principal',
    sq_decision: 'yes',
    sq_willing: 'yes',
  },
  availability: 'Tue 10:00 AM AEST',
  contactConsentGranted: true,
  researchConsentPreference: 'granted',
  recordingConsentPreference: 'declined',
  transcriptionAcknowledged: true,
});
assert.equal(optInNoRecording.recruitmentStatus, 'screened');
assert.equal(optInNoRecording.contactConsentStatus, 'granted');
assert.equal(optInNoRecording.researchConsentStatus, 'granted');
assert.equal(optInNoRecording.recordingConsentStatus, 'declined');
assert.equal(repo.consentAudits.length, 3); // contact, research, recording stored separately

// 5. Declining research participation marks participant rejected/suppressed
const optInDeclineResearch = await svc.submitPublicOptIn(brief.shareToken, {
  displayName: 'Jordan Lee',
  email: 'jordan@example.com.au',
  phoneE164: '+61412345679',
  roleTitle: 'Partner',
  company: 'Lee Advisory',
  geography: 'Melbourne, AU',
  segment: 'Accounting firm partners',
  screeningAnswers: {
    sq_industry: 'yes',
    sq_role: 'Partner',
    sq_decision: 'yes',
    sq_willing: 'no',
  },
  availability: 'Wed 2:00 PM AEST',
  contactConsentGranted: true,
  researchConsentPreference: 'declined',
  recordingConsentPreference: 'declined',
  transcriptionAcknowledged: true,
});
assert.equal(optInDeclineResearch.recruitmentStatus, 'rejected');
assert.equal(optInDeclineResearch.eligibilityStatus, 'suppressed');

// 6. Consultant approves Alex & checks dashboard funnel counts
await svc.updateParticipant('camp_rec_1', optInNoRecording.participantId, {
  recruitmentStatus: 'approved',
  eligibilityStatus: 'eligible',
});
const dashboard = await svc.getRecruitmentDashboard('camp_rec_1');
assert.equal(dashboard.totalParticipants, 2);
assert.equal(dashboard.funnel.approved, 1);
assert.equal(dashboard.funnel.rejected, 1);
assert.equal(dashboard.quotaProgress[0].recruitedCount, 1);

console.log('ALL_PARTICIPANT_RECRUITMENT_TESTS_PASSED');

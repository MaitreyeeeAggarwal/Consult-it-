import { supabase as defaultSupabase, isSupabaseConfigured as defaultConfigured } from '../config/db.js';
import { runDbQuery } from './persistenceUtils.js';

function rowToBrief(row) {
  if (!row) return null;
  return {
    briefId: row.brief_id,
    campaignId: row.campaign_id,
    projectId: row.project_id || null,
    researchObjective: row.research_objective,
    segmentQuotas: row.segment_quotas || [],
    screeningQuestions: row.screening_questions || [],
    recruitmentChannels: row.recruitment_channels || [],
    privacyNotice: row.privacy_notice,
    shareToken: row.share_token,
    isActive: row.is_active !== false,
    isPlanningAssumption: row.is_planning_assumption !== false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToParticipant(row) {
  if (!row) return null;
  return {
    participantId: row.participant_id,
    campaignId: row.campaign_id,
    displayName: row.display_name || '',
    email: row.email || '',
    phoneE164: row.phone_e164 || '',
    roleTitle: row.role_title || '',
    company: row.company || '',
    geography: row.geography || '',
    segment: row.segment || '',
    recruitmentSource: row.recruitment_source || 'manual_pilot',
    recruitmentStatus: row.recruitment_status || 'recruited',
    eligibilityStatus: row.eligibility_status || 'pending',
    screeningAnswers: row.screening_answers || {},
    screeningNotes: row.screening_notes || '',
    contactConsentStatus: row.contact_consent_status || 'pending',
    researchConsentStatus: row.research_consent_status || 'pending',
    recordingConsentStatus: row.recording_consent_status || 'pending',
    availability: row.availability || '',
    scheduledAt: row.scheduled_at || null,
    optedOut: Boolean(row.opted_out),
    notes: row.notes || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at,
  };
}

export function createRecruitmentRepository({
  db = defaultSupabase,
  configured = defaultConfigured,
} = {}) {
  async function saveBrief(brief) {
    const { data } = await runDbQuery(
      'Save recruitment brief',
      () =>
        db
          .from('recruitment_briefs')
          .upsert(
            [
              {
                brief_id: brief.briefId,
                campaign_id: brief.campaignId,
                project_id: brief.projectId || null,
                research_objective: brief.researchObjective,
                segment_quotas: brief.segmentQuotas || [],
                screening_questions: brief.screeningQuestions || [],
                recruitment_channels: brief.recruitmentChannels || [],
                privacy_notice: brief.privacyNotice,
                share_token: brief.shareToken,
                is_active: brief.isActive !== false,
                is_planning_assumption: brief.isPlanningAssumption !== false,
                created_at: brief.createdAt,
                updated_at: brief.updatedAt,
              },
            ],
            { onConflict: 'campaign_id' }
          )
          .select()
          .single(),
      { configured }
    );
    return rowToBrief(data) || brief;
  }

  async function findBriefByCampaignId(campaignId) {
    const { data } = await runDbQuery(
      'Fetch recruitment brief by campaign',
      () => db.from('recruitment_briefs').select('*').eq('campaign_id', campaignId).maybeSingle(),
      { configured }
    );
    return rowToBrief(data);
  }

  async function findBriefByShareToken(shareToken) {
    const { data } = await runDbQuery(
      'Fetch recruitment brief by share token',
      () => db.from('recruitment_briefs').select('*').eq('share_token', shareToken).maybeSingle(),
      { configured }
    );
    return rowToBrief(data);
  }

  async function upsertParticipant(p) {
    const { data } = await runDbQuery(
      'Upsert recruitment participant',
      () =>
        db
          .from('campaign_participants')
          .upsert(
            [
              {
                participant_id: p.participantId,
                campaign_id: p.campaignId,
                display_name: p.displayName || null,
                email: p.email || null,
                phone_e164: p.phoneE164 || null,
                role_title: p.roleTitle || null,
                company: p.company || null,
                geography: p.geography || null,
                segment: p.segment || null,
                recruitment_source: p.recruitmentSource || 'manual_pilot',
                recruitment_status: p.recruitmentStatus || 'recruited',
                eligibility_status: p.eligibilityStatus || 'pending',
                screening_answers: p.screeningAnswers || {},
                screening_notes: p.screeningNotes || null,
                contact_consent_status: p.contactConsentStatus || 'pending',
                research_consent_status: p.researchConsentStatus || 'pending',
                recording_consent_status: p.recordingConsentStatus || 'pending',
                availability: p.availability || null,
                scheduled_at: p.scheduledAt || null,
                opted_out: Boolean(p.optedOut),
                notes: p.notes || null,
                updated_at: new Date().toISOString(),
              },
            ],
            { onConflict: 'participant_id' }
          )
          .select()
          .single(),
      { configured }
    );
    return rowToParticipant(data);
  }

  async function findParticipantById(participantId) {
    const { data } = await runDbQuery(
      'Fetch participant by ID',
      () => db.from('campaign_participants').select('*').eq('participant_id', participantId).maybeSingle(),
      { configured }
    );
    return rowToParticipant(data);
  }

  async function listParticipantsByCampaign(campaignId) {
    const { data } = await runDbQuery(
      'List recruitment participants',
      () =>
        db
          .from('campaign_participants')
          .select('*')
          .eq('campaign_id', campaignId)
          .order('created_at', { ascending: false }),
      { configured }
    );
    return (data || []).map(rowToParticipant);
  }

  async function countInterviewsByParticipant(campaignId) {
    const { data } = await runDbQuery(
      'Count interviews for campaign participants',
      () => db.from('interviews').select('participant_id, status, interview_id').eq('campaign_id', campaignId),
      { configured }
    );
    const map = {};
    for (const row of data || []) {
      if (!row.participant_id) continue;
      if (!map[row.participant_id]) map[row.participant_id] = [];
      map[row.participant_id].push({
        interviewId: row.interview_id,
        status: row.status,
      });
    }
    return map;
  }

  async function recordConsentAudit(rec) {
    await runDbQuery(
      'Record consent audit entry',
      () =>
        db.from('consent_records').insert([
          {
            project_id: rec.projectId || null,
            participant_id: rec.participantId || null,
            interview_id: rec.interviewId || null,
            consent_type: rec.consentType,
            granted: Boolean(rec.granted),
            consent_source: rec.consentSource,
            purpose: rec.purpose,
            wording_shown: rec.wordingShown,
            granted_at: rec.grantedAt || new Date().toISOString(),
            revoked_at: rec.revokedAt || null,
            recorded_by: rec.recordedBy || null,
          },
        ]),
      { configured }
    );
  }

  return {
    saveBrief,
    findBriefByCampaignId,
    findBriefByShareToken,
    upsertParticipant,
    findParticipantById,
    listParticipantsByCampaign,
    countInterviewsByParticipant,
    recordConsentAudit,
  };
}

export const recruitmentRepository = createRecruitmentRepository();

import { supabase as defaultSupabase, isSupabaseConfigured as defaultConfigured } from '../config/db.js';
import { CampaignSchema } from '../services/campaign/campaignSchemas.js';
import { runDbQuery } from './persistenceUtils.js';

function rowToCampaign(row) {
  if (!row) return null;
  return CampaignSchema.parse({
    campaignId: row.campaign_id,
    projectId: row.project_id,
    researchPlanId: row.research_plan_id,
    interviewPlanId: row.interview_plan_id,
    interviewPlanVersion: row.interview_plan_version,
    name: row.name,
    targetSegment: row.target_segment,
    targetSampleSize: row.target_sample_size,
    durationMinutes: row.duration_minutes,
    interviewMethod: row.interview_method,
    callingSchedule: row.calling_schedule || '',
    status: row.status === 'ready_for_pilot' ? 'ready_for_pilot' : 'draft',
    isIllustrativeOrPilot: true,
    checklist: row.checklist || {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

export function createCampaignRepository({
  db = defaultSupabase,
  configured = defaultConfigured,
} = {}) {
  async function save(campaign) {
    const parsed = CampaignSchema.parse(campaign);

    await runDbQuery(
      'Save campaign',
      () =>
        db.from('campaigns').upsert(
          [
            {
              campaign_id: parsed.campaignId,
              project_id: parsed.projectId,
              research_plan_id: parsed.researchPlanId,
              interview_plan_id: parsed.interviewPlanId,
              interview_plan_version: parsed.interviewPlanVersion,
              name: parsed.name,
              target_segment: parsed.targetSegment,
              target_sample_size: parsed.targetSampleSize,
              duration_minutes: parsed.durationMinutes,
              interview_method: parsed.interviewMethod,
              calling_schedule: parsed.callingSchedule || '',
              status: parsed.status,
              checklist: parsed.checklist,
              created_at: parsed.createdAt,
              updated_at: parsed.updatedAt,
            },
          ],
          { onConflict: 'campaign_id' }
        ),
      { configured }
    );

    return parsed;
  }

  async function findById(campaignId) {
    const { data } = await runDbQuery(
      'Fetch campaign',
      () =>
        db
          .from('campaigns')
          .select('*')
          .eq('campaign_id', campaignId)
          .maybeSingle(),
      { configured }
    );
    return rowToCampaign(data);
  }

  async function list() {
    const { data } = await runDbQuery(
      'List campaigns',
      () => db.from('campaigns').select('*').order('created_at', { ascending: false }),
      { configured }
    );
    return (data || []).map(rowToCampaign);
  }

  async function saveParticipant(participant) {
    const { data } = await runDbQuery(
      'Save campaign participant',
      () =>
        db
          .from('campaign_participants')
          .upsert(
            [
              {
                participant_id: participant.participantId,
                campaign_id: participant.campaignId,
                display_name: participant.displayName || null,
                phone_e164: participant.phoneE164 || null,
                segment: participant.segment || null,
                eligibility_status: participant.eligibilityStatus || 'pending',
                opted_out: Boolean(participant.optedOut),
              },
            ],
            { onConflict: 'participant_id' }
          )
          .select()
          .single(),
      { configured }
    );
    return data;
  }

  async function findParticipantById(participantId) {
    const { data } = await runDbQuery(
      'Fetch campaign participant',
      () =>
        db
          .from('campaign_participants')
          .select('*')
          .eq('participant_id', participantId)
          .maybeSingle(),
      { configured }
    );
    return data || null;
  }

  async function listParticipants(campaignId) {
    const { data } = await runDbQuery(
      'List campaign participants',
      () =>
        db
          .from('campaign_participants')
          .select('*')
          .eq('campaign_id', campaignId)
          .order('created_at', { ascending: false }),
      { configured }
    );
    return data || [];
  }

  return {
    save,
    findById,
    list,
    saveParticipant,
    findParticipantById,
    listParticipants,
  };
}

export const campaignRepository = createCampaignRepository();

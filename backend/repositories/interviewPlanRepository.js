import { supabase as defaultSupabase, isSupabaseConfigured as defaultConfigured } from '../config/db.js';
import { InterviewPlanSchema } from '../services/interviewDesigner/interviewSchemas.js';
import { runDbQuery } from './persistenceUtils.js';

export function createInterviewPlanRepository({
  db = defaultSupabase,
  configured = defaultConfigured,
} = {}) {
  async function save(plan) {
    const parsed = InterviewPlanSchema.parse(plan);

    await runDbQuery(
      'Save interview plan',
      () =>
        db.from('interview_plans').upsert(
          [
            {
              plan_id: parsed.planId,
              research_plan_id: parsed.researchPlanId,
              project_id: parsed.projectId,
              version: parsed.version,
              status: parsed.status,
              research_mode: parsed.researchMode,
              duration_minutes: parsed.durationMinutes,
              plan_payload: parsed,
              approved_at: parsed.approvedAt || null,
              created_at: parsed.createdAt,
              updated_at: parsed.updatedAt,
            },
          ],
          { onConflict: 'plan_id' }
        ),
      { configured }
    );

    return parsed;
  }

  async function findById(planId) {
    const { data } = await runDbQuery(
      'Fetch interview plan',
      () =>
        db
          .from('interview_plans')
          .select('plan_payload')
          .eq('plan_id', planId)
          .maybeSingle(),
      { configured }
    );
    return data?.plan_payload ? InterviewPlanSchema.parse(data.plan_payload) : null;
  }

  async function listByResearchPlan(researchPlanId) {
    const { data } = await runDbQuery(
      'List interview plans',
      () =>
        db
          .from('interview_plans')
          .select('plan_payload')
          .eq('research_plan_id', researchPlanId)
          .order('created_at', { ascending: false }),
      { configured }
    );
    return (data || []).map((row) => InterviewPlanSchema.parse(row.plan_payload));
  }

  return { save, findById, listByResearchPlan };
}

export const interviewPlanRepository = createInterviewPlanRepository();

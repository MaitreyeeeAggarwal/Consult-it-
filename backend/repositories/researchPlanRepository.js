import { supabase as defaultSupabase, isSupabaseConfigured as defaultConfigured } from '../config/db.js';
import { ResearchBlueprintSchema } from '../services/researchPlanner/researchPlannerSchemas.js';
import { runDbQuery } from './persistenceUtils.js';

export function createResearchPlanRepository({
  db = defaultSupabase,
  configured = defaultConfigured,
} = {}) {
  async function save(blueprint) {
    const parsed = ResearchBlueprintSchema.parse(blueprint);
    const brief = parsed.brief;

    // 1. Upsert parent research_projects row so FK always holds
    await runDbQuery(
      'Save research project',
      () =>
        db.from('research_projects').upsert(
          [
            {
              id: parsed.projectId,
              objective: brief.objective,
              decision_to_inform: brief.decisionToInform,
              target_audience: brief.targetAudience,
              geography: brief.targetAudience?.[0]?.geography || '',
              research_mode: brief.researchMode,
              updated_at: parsed.updatedAt,
            },
          ],
          { onConflict: 'id' }
        ),
      { configured }
    );

    // 2. Upsert research_plan_versions row
    await runDbQuery(
      'Save research plan',
      () =>
        db.from('research_plan_versions').upsert(
          [
            {
              plan_id: parsed.planId,
              project_id: parsed.projectId,
              version: parsed.version,
              source_dossier_id: parsed.sourceDossierId,
              blueprint: parsed,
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
      'Fetch research plan',
      () =>
        db
          .from('research_plan_versions')
          .select('blueprint')
          .eq('plan_id', planId)
          .maybeSingle(),
      { configured }
    );
    return data?.blueprint ? ResearchBlueprintSchema.parse(data.blueprint) : null;
  }

  async function list() {
    const { data } = await runDbQuery(
      'List research plans',
      () =>
        db
          .from('research_plan_versions')
          .select('blueprint')
          .order('created_at', { ascending: false }),
      { configured }
    );
    return (data || []).map((row) => ResearchBlueprintSchema.parse(row.blueprint));
  }

  return { save, findById, list };
}

export const researchPlanRepository = createResearchPlanRepository();

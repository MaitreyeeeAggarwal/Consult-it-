import crypto from 'node:crypto';
import { ResearchBriefSchema, ResearchBlueprintSchema, LearningObjectiveSchema } from './researchPlannerSchemas.js';
import { mapDossierToEvidenceInventory, buildEvidenceAssessmentSummary } from './evidenceMapper.js';
import { generateHypotheses } from './hypothesisGenerator.js';
import { detectInformationGaps } from './informationGapDetector.js';

// In-memory store so Research Plans work cleanly even when Supabase DNS is offline
const researchPlansStore = new Map();

function makeId(prefix) {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

function buildLearningObjectivesFromGaps(informationGaps = []) {
  return informationGaps.slice(0, 8).map((gap, idx) =>
    LearningObjectiveSchema.parse({
      objectiveId: `obj-${idx + 1}`,
      description: gap.question,
      priority: gap.priority,
      relatedGapIds: [gap.gapId],
      relatedHypothesisIds: gap.relatedHypothesisIds || [],
      recommendedMethod: gap.recommendedMethod || 'interview',
    })
  );
}

/**
 * Service 1: Research Planner
 * Converts a research objective + secondary research dossier into a structured
 * ResearchBlueprint containing Brief, Evidence Inventory, Untested Hypotheses,
 * Prioritised Information Gaps, and Learning Objectives.
 */
export async function createResearchPlan({
  projectId,
  objective,
  decisionToInform,
  targetAudience,
  geography = '',
  researchMode = 'mixed',
  constraints = {},
  dossier = null,
  existingHypotheses = [],
}) {
  const now = new Date().toISOString();
  const resolvedProjectId = projectId || makeId('proj');
  const planId = makeId('rplan');

  const normalizedAudience = Array.isArray(targetAudience) && targetAudience.length > 0
    ? targetAudience.map((seg, idx) =>
        typeof seg === 'string'
          ? {
              segmentId: `seg-${idx + 1}`,
              description: seg.trim(),
              geography,
              inclusionCriteria: [],
              exclusionCriteria: [],
            }
          : {
              segmentId: seg.segmentId || `seg-${idx + 1}`,
              description: seg.description,
              geography: seg.geography || geography,
              inclusionCriteria: seg.inclusionCriteria || [],
              exclusionCriteria: seg.exclusionCriteria || [],
            }
      )
    : [
        {
          segmentId: 'seg-1',
          description: String(targetAudience || 'Target buyers and practitioners').trim(),
          geography,
          inclusionCriteria: [],
          exclusionCriteria: [],
        },
      ];

  const brief = ResearchBriefSchema.parse({
    projectId: resolvedProjectId,
    objective: String(objective || '').trim(),
    decisionToInform: String(decisionToInform || objective || '').trim(),
    targetAudience: normalizedAudience,
    constraints: {
      maxInterviewDurationMinutes: Number(constraints.maxInterviewDurationMinutes) || 15,
      desiredParticipantCount: Number(constraints.desiredParticipantCount) || 10,
      ...(constraints.budget !== undefined ? { budget: Number(constraints.budget) } : {}),
      ...(constraints.deadline ? { deadline: String(constraints.deadline) } : {}),
    },
    researchMode: ['exploratory', 'validation', 'mixed'].includes(researchMode) ? researchMode : 'mixed',
  });

  // Step 1: Deterministic Evidence Inventory & Strict Assessment Summary
  const evidenceInventory = mapDossierToEvidenceInventory(dossier, geography);
  const evidenceAssessment = buildEvidenceAssessmentSummary(evidenceInventory, dossier);

  // Step 2: Generate Untested Hypotheses
  const hypotheses = await generateHypotheses({
    brief,
    evidenceInventory,
    existingHypotheses: Array.isArray(existingHypotheses)
      ? existingHypotheses.map(String).filter(Boolean)
      : [],
  });

  // Step 3: Identify & Deterministically Score Information Gaps
  const { informationGaps, alreadyKnownSummary } = await detectInformationGaps({
    brief,
    evidenceInventory,
    evidenceAssessment,
    hypotheses,
    contradictions: dossier?.contradictions || [],
  });

  // Step 4: Derive Learning Objectives from Top Gaps
  const learningObjectives = buildLearningObjectivesFromGaps(informationGaps);
  const recommendedMethods = Array.from(new Set(informationGaps.map((g) => g.recommendedMethod)));

  const blueprint = ResearchBlueprintSchema.parse({
    planId,
    projectId: resolvedProjectId,
    version: 1,
    sourceDossierId: dossier?.reportId || 'manual',
    brief,
    evidenceInventory,
    evidenceAssessment,
    hypotheses,
    informationGaps,
    learningObjectives,
    recommendedMethods,
    alreadyKnownSummary,
    createdAt: now,
    updatedAt: now,
  });

  researchPlansStore.set(planId, blueprint);
  return blueprint;
}

export function getResearchPlan(planId) {
  return researchPlansStore.get(planId) || null;
}

export function listResearchPlans() {
  return Array.from(researchPlansStore.values()).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
}

export function updateResearchPlan(planId, patch = {}) {
  const existing = researchPlansStore.get(planId);
  if (!existing) return null;

  const updated = ResearchBlueprintSchema.parse({
    ...existing,
    ...(patch.brief ? { brief: { ...existing.brief, ...patch.brief } } : {}),
    ...(Array.isArray(patch.hypotheses) ? { hypotheses: patch.hypotheses } : {}),
    ...(Array.isArray(patch.informationGaps) ? { informationGaps: patch.informationGaps } : {}),
    ...(Array.isArray(patch.learningObjectives) ? { learningObjectives: patch.learningObjectives } : {}),
    ...(Array.isArray(patch.alreadyKnownSummary) ? { alreadyKnownSummary: patch.alreadyKnownSummary } : {}),
    version: existing.version + 1,
    updatedAt: new Date().toISOString(),
  });

  researchPlansStore.set(planId, updated);
  return updated;
}

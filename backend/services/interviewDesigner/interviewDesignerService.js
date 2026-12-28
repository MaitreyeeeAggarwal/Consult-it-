import crypto from 'node:crypto';
import { getResearchPlan } from '../researchPlanner/researchPlannerService.js';
import { InterviewPlanSchema, InterviewQuestionSchema } from './interviewSchemas.js';
import { generateQuestionCandidates } from './questionGenerator.js';
import { evaluateQuestionCandidates } from './questionEvaluator.js';
import { assembleInterviewGuide } from './interviewGuideAssembler.js';
import { interviewPlanRepository } from '../../repositories/interviewPlanRepository.js';

function makeId(prefix) {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

/**
 * Service 2: Interview Designer
 * Converts a ResearchBlueprint into a draft InterviewPlan using:
 *   A. Question Candidate Generator
 *   B. Question Evaluator (5-factor formula + hard rejection rules)
 *   C. Deterministic Interview Guide Assembler
 */
export async function generateInterviewPlan({
  researchPlanId,
  researchMode,
  durationMinutes,
  maxQuestions = 12,
}) {
  const blueprint = await getResearchPlan(researchPlanId);
  if (!blueprint) {
    const err = new Error(`Research plan "${researchPlanId}" not found.`);
    err.status = 404;
    throw err;
  }

  const effectiveMode = ['exploratory', 'validation', 'mixed'].includes(researchMode)
    ? researchMode
    : blueprint.brief.researchMode;
  const effectiveDuration =
    Number(durationMinutes) > 0
      ? Math.round(Number(durationMinutes))
      : blueprint.brief.constraints?.maxInterviewDurationMinutes || 15;

  // Step A: Generate candidate questions
  const candidates = await generateQuestionCandidates({
    blueprint,
    researchMode: effectiveMode,
    durationMinutes: effectiveDuration,
  });

  // Step B: Score & filter candidates (hard rejection rules + Q formula)
  const { accepted, rejected } = await evaluateQuestionCandidates({
    brief: blueprint.brief,
    candidates,
    researchMode: effectiveMode,
  });

  // Step C: Assemble coherent conversation guide
  const { interviewGuide, estimatedTotalSeconds } = assembleInterviewGuide({
    acceptedCandidates: accepted.length > 0 ? accepted : candidates,
    learningObjectives: blueprint.learningObjectives,
    durationMinutes: effectiveDuration,
    maxQuestions,
  });

  const screeningQuestions = interviewGuide
    .filter((q) => q.questionType === 'screening' || q.questionType === 'context')
    .map((q) => q.text);

  const now = new Date().toISOString();
  const planId = makeId('iplan');

  const interviewPlan = InterviewPlanSchema.parse({
    planId,
    researchPlanId: blueprint.planId,
    projectId: blueprint.projectId,
    version: 1,
    status: 'draft',
    researchMode: effectiveMode,
    learningObjectives: blueprint.learningObjectives
      .filter((o) => o.recommendedMethod === 'interview' || o.recommendedMethod === 'experiment')
      .map((o) => ({
        objectiveId: o.objectiveId,
        description: o.description,
        priority: o.priority,
      })),
    participantSegments: blueprint.brief.targetAudience.map((seg) => ({
      segmentId: seg.segmentId,
      description: seg.description,
      screeningQuestions,
      targetCount: blueprint.brief.constraints?.desiredParticipantCount || 10,
    })),
    interviewGuide,
    rejectedCandidates: rejected,
    durationMinutes: effectiveDuration,
    estimatedTotalSeconds,
    consentRequirements: {
      discloseAi: true,
      recordingConsent: true,
      allowOptOut: true,
    },
    completionCriteria: {
      requiredObjectives: blueprint.learningObjectives
        .filter((o) => o.recommendedMethod === 'interview')
        .slice(0, 4)
        .map((o) => o.objectiveId),
      minUsefulEvidenceItems: Math.min(5, Math.max(2, interviewGuide.length - 3)),
      maxDurationMinutes: effectiveDuration,
    },
    sourceDossierVersion: `${blueprint.sourceDossierId}:v${blueprint.version}`,
    createdAt: now,
    updatedAt: now,
  });

  await interviewPlanRepository.save(interviewPlan);
  return { ...interviewPlan, persistence_status: 'SAVED' };
}

export async function getInterviewPlan(planId) {
  return interviewPlanRepository.findById(planId);
}

export async function listInterviewPlansForResearchPlan(researchPlanId) {
  return interviewPlanRepository.listByResearchPlan(researchPlanId);
}

/**
 * Updates a draft InterviewPlan.
 * Approved plans are immutable — editing an approved plan creates a new draft version.
 */
export async function updateInterviewPlan(planId, patch = {}) {
  const existing = await interviewPlanRepository.findById(planId);
  if (!existing) return null;

  const isEditingApproved = existing.status === 'approved';
  const targetPlanId = isEditingApproved ? makeId('iplan') : existing.planId;
  const nextVersion = isEditingApproved ? existing.version + 1 : existing.version;

  const nextGuide = Array.isArray(patch.interviewGuide)
    ? patch.interviewGuide.map((q, idx) =>
        InterviewQuestionSchema.parse({
          ...q,
          questionId: q.questionId || `q-${idx + 1}`,
        })
      )
    : existing.interviewGuide;

  const updated = InterviewPlanSchema.parse({
    ...existing,
    planId: targetPlanId,
    version: nextVersion,
    status: 'draft',
    approvedAt: undefined,
    interviewGuide: nextGuide,
    ...(Array.isArray(patch.learningObjectives) ? { learningObjectives: patch.learningObjectives } : {}),
    ...(patch.durationMinutes ? { durationMinutes: Number(patch.durationMinutes) } : {}),
    ...(patch.consentRequirements ? { consentRequirements: { ...existing.consentRequirements, ...patch.consentRequirements } } : {}),
    updatedAt: new Date().toISOString(),
  });

  await interviewPlanRepository.save(updated);
  return { ...updated, persistence_status: 'SAVED' };
}

/**
 * Freezes and approves an InterviewPlan so Campaign Manager can consume an immutable version.
 */
export async function approveInterviewPlan(planId) {
  const existing = await interviewPlanRepository.findById(planId);
  if (!existing) return null;
  if (existing.status === 'approved') return { ...existing, persistence_status: 'SAVED' };

  const approved = InterviewPlanSchema.parse({
    ...existing,
    status: 'approved',
    approvedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  await interviewPlanRepository.save(approved);
  return { ...approved, persistence_status: 'SAVED' };
}

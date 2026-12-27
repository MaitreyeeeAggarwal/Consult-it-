import { InterviewQuestionSchema } from './interviewSchemas.js';

const PHASE_ORDER = [
  'introduction',
  'qualification',
  'behaviour',
  'pain_points',
  'alternatives',
  'validation',
  'closing',
];

function mapQuestionTypeToPhase(q) {
  if (q.questionType === 'screening') return 'qualification';
  if (q.questionType === 'context') return 'qualification';
  if (q.questionType === 'behavioural') return 'behaviour';
  if (q.questionType === 'quantitative' || q.questionType === 'motivational') return 'pain_points';
  if (q.questionType === 'alternative') return 'alternatives';
  if (q.questionType === 'pricing' || q.questionType === 'concept_validation') return 'validation';
  if (q.questionType === 'closing') return 'closing';
  return 'behaviour';
}

function estimateQuestionTotalSeconds(q) {
  const base = Number(q.estimatedSeconds) > 0 ? Number(q.estimatedSeconds) : 75;
  // Reserve realistic time for adaptive follow-ups on core behavioural & pain-point questions (Issue C)
  const needsFollowUpBuffer =
    q.questionType === 'behavioural' ||
    q.questionType === 'quantitative' ||
    q.questionType === 'motivational' ||
    q.questionType === 'alternative';
  const followUpCount = Array.isArray(q.followUpPrompts) && q.followUpPrompts.length > 0
    ? Math.min(2, q.followUpPrompts.length)
    : needsFollowUpBuffer
    ? 1
    : 0;
  return base + followUpCount * 45;
}

/**
 * Step C: Deterministic Interview Guide Assembler
 * Orders evaluated questions into a coherent conversation arc:
 *   Introduction -> Qualification -> Behaviour -> Pain Points -> Alternatives -> Validation -> Closing
 * Accounts for adaptive follow-up time so the guide fits the target duration honestly.
 */
export function assembleInterviewGuide({
  acceptedCandidates = [],
  learningObjectives = [],
  durationMinutes = 15,
  maxQuestions = 12,
}) {
  const maxSeconds = Math.max(300, durationMinutes * 60 - 60); // reserve ~60s for intro/consent
  const selected = [];
  const usedIds = new Set();
  const coveredObjectives = new Set();
  let totalSeconds = 60; // AI disclosure + consent intro

  // Pass 1: Pick the highest-scoring candidate for each objective (up to maxQuestions - 1)
  const sortedObjectives = [...learningObjectives].sort((a, b) => b.priority - a.priority);
  for (const obj of sortedObjectives) {
    if (selected.length >= maxQuestions - 1) break;
    const match = acceptedCandidates.find(
      (c) => !usedIds.has(c.questionId) && c.learningObjectiveId === obj.objectiveId
    );
    const qTotal = match ? estimateQuestionTotalSeconds(match) : 0;
    if (match && totalSeconds + qTotal <= maxSeconds) {
      usedIds.add(match.questionId);
      coveredObjectives.add(obj.objectiveId);
      selected.push(match);
      totalSeconds += qTotal;
    }
  }

  // Pass 2: Always include at least 1 qualification/screening and 1 closing question if available
  const ensureType = (types) => {
    if (selected.some((s) => types.includes(s.questionType))) return;
    const candidate = acceptedCandidates.find(
      (c) => !usedIds.has(c.questionId) && types.includes(c.questionType)
    );
    if (candidate) {
      usedIds.add(candidate.questionId);
      selected.push(candidate);
      totalSeconds += estimateQuestionTotalSeconds(candidate);
    }
  };
  ensureType(['screening', 'context']);
  ensureType(['closing']);

  // Pass 3: Fill remaining time/question budget by highest quality score
  for (const cand of acceptedCandidates) {
    if (selected.length >= maxQuestions) break;
    if (usedIds.has(cand.questionId)) continue;
    const qTotal = estimateQuestionTotalSeconds(cand);
    if (totalSeconds + qTotal > maxSeconds) continue;
    usedIds.add(cand.questionId);
    selected.push(cand);
    totalSeconds += qTotal;
  }

  // Sort deterministically by conversation phase order, then priority descending
  const ordered = selected
    .map((q) => ({ ...q, phase: mapQuestionTypeToPhase(q) }))
    .sort((a, b) => {
      const pa = PHASE_ORDER.indexOf(a.phase);
      const pb = PHASE_ORDER.indexOf(b.phase);
      if (pa !== pb) return pa - pb;
      return b.priority - a.priority;
    })
    .map((q, idx) =>
      InterviewQuestionSchema.parse({
        ...q,
        questionId: `q-${idx + 1}`,
        status: 'pending',
        evidence: [],
      })
    );

  return {
    interviewGuide: ordered,
    estimatedTotalSeconds: totalSeconds,
    coveredObjectiveIds: Array.from(coveredObjectives),
  };
}

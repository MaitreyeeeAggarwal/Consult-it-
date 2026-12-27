import { callUnifiedLLM } from '../llmRouter.js';
import { buildQuestionEvaluationPrompt } from '../../prompts/questionEvaluationPrompt.js';

function clamp1to10(val, fallback = 6) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(10, Math.round(n)));
}

/**
 * Deterministic question quality formula:
 *   Q = 0.30D + 0.25I + 0.20S + 0.15N + 0.10R
 */
export function computeQuestionQualityScore(scores) {
  const D = clamp1to10(scores?.decisionRelevance);
  const I = clamp1to10(scores?.informationGain);
  const S = clamp1to10(scores?.specificity);
  const N = clamp1to10(scores?.neutrality);
  const R = clamp1to10(scores?.participantRelevance);
  const Q = 0.3 * D + 0.25 * I + 0.2 * S + 0.15 * N + 0.1 * R;
  return {
    scores: {
      decisionRelevance: D,
      informationGain: I,
      specificity: S,
      neutrality: N,
      participantRelevance: R,
    },
    priority: Number(Q.toFixed(2)),
  };
}

/**
 * Deterministic hard-rejection checks for leading/suggestive or duplicate questions.
 */
export function detectLeadingOrDuplicateIssue(text, seenNormalizedTexts) {
  const raw = String(text || '').trim();
  const lower = raw.toLowerCase();

  // Leading / hypothetical pitch detection
  if (/^\s*would you (use|buy|pay for|recommend)\b/i.test(raw)) {
    return 'Hypothetical opinion/pitch question ("Would you use/buy..."). Ask about past behaviour or spending instead.';
  }
  if (/^\s*(do you agree|don'?t you think|isn'?t it true)\b/i.test(raw)) {
    return 'Leading question phrasing biases participant responses.';
  }
  if (lower.includes('waste too much time') || lower.includes('too unreliable')) {
    return 'Assumes hypothesis is true inside the question wording.';
  }

  // Compound question detection (multiple question marks in one prompt)
  const qMarks = (raw.match(/\?/g) || []).length;
  if (qMarks > 1) {
    return 'Compound question containing multiple separate questions. Split into one focused question.';
  }

  // Overloaded multi-part directive (e.g. a question + "Walk me through... and what were the consequences?")
  if (/\?\s+walk me through\b/i.test(raw) || /\b(and what were the consequences|and how did it affect|and what happened because)\b/i.test(raw)) {
    return 'Overloaded question combining multiple asks. Keep one short primary question and move probes to followUpPrompts.';
  }

  // Assumes work is manual without establishing workflow first
  if (/\b(satisfy manually|handle manually|do manually|manual process)\b/i.test(raw) && !/\bwhether|if\b/i.test(raw)) {
    return 'Assumes the workflow is manual before confirming how the participant actually performs it.';
  }

  // Exact/near duplicate check
  const norm = lower.replace(/[^a-z0-9]+/g, ' ').trim();
  if (seenNormalizedTexts.has(norm)) {
    return 'Duplicate of an already accepted question.';
  }
  seenNormalizedTexts.add(norm);
  return null;
}

/**
 * Step B: Question Evaluator
 * Combines LLM rubric scoring with deterministic formula & hard rejection rules.
 */
export async function evaluateQuestionCandidates({ brief, candidates, researchMode }) {
  const evalMap = new Map();

  try {
    const { system, prompt } = buildQuestionEvaluationPrompt({ brief, candidates, researchMode });
    const { data } = await callUnifiedLLM(prompt, system, {
      isJson: true,
      temperature: 0.1,
      maxTokens: 2500,
      fast: true,
    });
    for (const ev of Array.isArray(data?.evaluations) ? data.evaluations : []) {
      if (ev?.questionId) evalMap.set(ev.questionId, ev);
    }
  } catch (err) {
    console.warn(`[InterviewDesigner] Evaluator LLM fallback: ${err.message}`);
  }

  const seenNormalizedTexts = new Set();
  const accepted = [];
  const rejected = [];

  for (const cand of candidates) {
    const detRejectReason = detectLeadingOrDuplicateIssue(cand.text, seenNormalizedTexts);
    const llmEval = evalMap.get(cand.questionId);
    const { scores, priority } = computeQuestionQualityScore(llmEval?.scores);

    if (detRejectReason) {
      rejected.push({
        questionId: cand.questionId,
        text: cand.text,
        reason: detRejectReason,
        qualityScore: priority,
      });
      continue;
    }

    if (llmEval?.reject && llmEval?.rejectReason) {
      rejected.push({
        questionId: cand.questionId,
        text: cand.text,
        reason: llmEval.rejectReason,
        qualityScore: priority,
      });
      continue;
    }

    // Disallow concept validation/pricing pitches in pure exploratory mode
    if (
      researchMode === 'exploratory' &&
      (cand.questionType === 'concept_validation' || cand.questionType === 'pricing')
    ) {
      rejected.push({
        questionId: cand.questionId,
        text: cand.text,
        reason: 'Excluded from pure exploratory mode to avoid introducing solutions prematurely.',
        qualityScore: priority,
      });
      continue;
    }

    accepted.push({
      ...cand,
      qualityScores: scores,
      priority,
    });
  }

  // Sort highest quality score first
  accepted.sort((a, b) => b.priority - a.priority);
  return { accepted, rejected };
}

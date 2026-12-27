import { callUnifiedLLM } from '../llmRouter.js';
import { buildAdaptiveInterviewPrompt } from '../../prompts/adaptiveInterviewPrompt.js';
import { NextTurnSchema } from './interviewSchemas.js';

function quoteExistsInTranscript(quote = '', conversationHistory = [], latestAnswer = '') {
  const norm = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const qNorm = norm(quote);
  if (!qNorm || qNorm.length < 6) return false;

  const participantCorpus = norm(
    [
      ...conversationHistory.filter((t) => t.role === 'participant').map((t) => t.text),
      latestAnswer,
    ].join(' ')
  );

  return participantCorpus.includes(qNorm);
}

/**
 * Deterministic fallback when LLM fails or times out during a live interview:
 * Picks the next unanswered approved question (skipping any whose learning objective
 * is already satisfied), or closes gracefully if time is up.
 */
function buildSafeFallbackTurn({ state, latestAnswer, reason }) {
  const remaining = Number(state.remainingTimeSeconds) || 0;
  const satisfiedObjectiveIds = new Set(
    (state.learningObjectives || [])
      .filter((o) => o.status === 'satisfied')
      .map((o) => o.objectiveId)
  );
  const answeredSet = new Set(state.answeredQuestionIds || []);

  if (remaining <= 45) {
    return NextTurnSchema.parse({
      action: 'end_interview',
      nextQuestion: 'Thank you so much for your time and detailed examples—we have everything we need.',
      linkedObjectiveIds: [],
      reason: reason || 'Time budget reached; closing interview gracefully.',
      answerQuality: latestAnswer?.trim() ? 'partial' : 'insufficient',
      newEvidence: [],
      objectiveUpdates: [],
    });
  }

  const nextApproved = (state.interviewGuide || []).find(
    (q) =>
      !answeredSet.has(q.questionId) &&
      (!q.learningObjectiveId || !satisfiedObjectiveIds.has(q.learningObjectiveId))
  );

  if (!nextApproved) {
    return NextTurnSchema.parse({
      action: 'end_interview',
      nextQuestion: 'Is there anything else about your workflow that we have not covered?',
      linkedObjectiveIds: [],
      reason: reason || 'All approved questions and learning objectives have been covered.',
      answerQuality: 'partial',
      newEvidence: [],
      objectiveUpdates: [],
    });
  }

  return NextTurnSchema.parse({
    action: 'ask_next_question',
    nextQuestion: nextApproved.text,
    linkedObjectiveIds: nextApproved.learningObjectiveId ? [nextApproved.learningObjectiveId] : [],
    reason: reason || 'Fallback to next unanswered approved question.',
    answerQuality: 'partial',
    newEvidence: [],
    objectiveUpdates: [],
  });
}

/**
 * Phase 3: Adaptive Question Engine
 * Combines LLM interpretation with deterministic guardrails:
 * - Enforces time limit (graceful end_interview)
 * - Skips unnecessary repetition of already-satisfied objectives / answered questions
 * - Investigates contradictions neutrally rather than defending hypotheses
 * - Strips any extracted evidence whose supportingQuote is NOT present in the actual transcript
 * - Falls back safely to the next approved question if the LLM fails/times out
 */
export async function decideNextInterviewTurn({ state, latestAnswer, llmCaller = callUnifiedLLM }) {
  const remaining = Number(state?.remainingTimeSeconds) || 0;
  if (remaining <= 30) {
    return buildSafeFallbackTurn({
      state,
      latestAnswer,
      reason: 'Deterministic time-limit cutoff reached.',
    });
  }

  let llmDecision = null;
  try {
    const { system, prompt } = buildAdaptiveInterviewPrompt({ state, latestAnswer });
    const res = await llmCaller(prompt, system, {
      isJson: true,
      temperature: 0.2,
      maxTokens: 1200,
      fast: true,
    });
    llmDecision = res?.data || null;
  } catch (err) {
    console.warn(`[AdaptiveQuestionEngine] LLM failed (${err.message}); falling back to safe approved question.`);
    return buildSafeFallbackTurn({
      state,
      latestAnswer,
      reason: `LLM unavailable (${err.message}); fell back to next approved question.`,
    });
  }

  const parsed = NextTurnSchema.safeParse(llmDecision);
  if (!parsed.success) {
    return buildSafeFallbackTurn({
      state,
      latestAnswer,
      reason: 'LLM returned invalid turn schema; fell back to next approved question.',
    });
  }

  const decision = parsed.data;

  // Guardrail 1: Every extracted evidence quote MUST exist verbatim in the participant's transcript
  const verifiedEvidence = (decision.newEvidence || []).filter((item) =>
    quoteExistsInTranscript(item.supportingQuote, state.conversationHistory || [], latestAnswer)
  );

  // Guardrail 2: Skip repetition — if action is ask_next_question and it matches an already answered question
  // or a satisfied learning objective, deterministically advance to the next unanswered approved question.
  const answeredSet = new Set(state.answeredQuestionIds || []);
  const satisfiedObjectiveIds = new Set(
    (state.learningObjectives || [])
      .filter((o) => o.status === 'satisfied')
      .map((o) => o.objectiveId)
  );
  for (const upd of decision.objectiveUpdates || []) {
    if (upd.status === 'satisfied') satisfiedObjectiveIds.add(upd.objectiveId);
  }

  let finalAction = decision.action;
  let finalNextQuestion = decision.nextQuestion;
  let finalLinkedIds = decision.linkedObjectiveIds;
  let finalReason = decision.reason;

  if (finalAction === 'ask_next_question' && finalNextQuestion) {
    const qNorm = finalNextQuestion.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const matchesAlreadyCovered = (state.interviewGuide || []).some((q) => {
      const gNorm = q.text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const sameText = gNorm === qNorm;
      const isCovered = answeredSet.has(q.questionId) || (q.learningObjectiveId && satisfiedObjectiveIds.has(q.learningObjectiveId));
      return sameText && isCovered;
    });

    if (matchesAlreadyCovered) {
      const fallback = buildSafeFallbackTurn({
        state: {
          ...state,
          learningObjectives: (state.learningObjectives || []).map((o) =>
            satisfiedObjectiveIds.has(o.objectiveId) ? { ...o, status: 'satisfied' } : o
          ),
        },
        latestAnswer,
        reason: 'Skipped repeated question whose objective is already satisfied.',
      });
      finalAction = fallback.action;
      finalNextQuestion = fallback.nextQuestion;
      finalLinkedIds = fallback.linkedObjectiveIds;
      finalReason = fallback.reason;
    }
  }

  return NextTurnSchema.parse({
    action: finalAction,
    nextQuestion: finalNextQuestion,
    linkedObjectiveIds: finalLinkedIds,
    reason: finalReason,
    answerQuality: decision.answerQuality,
    newEvidence: verifiedEvidence,
    objectiveUpdates: decision.objectiveUpdates,
  });
}

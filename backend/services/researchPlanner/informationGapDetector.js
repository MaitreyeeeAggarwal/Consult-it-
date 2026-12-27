import { callUnifiedLLM } from '../llmRouter.js';
import { buildInformationGapPrompt } from '../../prompts/researchPlannerPrompt.js';
import { InformationGapSchema } from './researchPlannerSchemas.js';
import { buildEstablishedFindingsSummary } from './evidenceMapper.js';

function clamp1to10(val, fallback = 5) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(10, Math.round(n)));
}

/**
 * Deterministic prioritisation formula:
 *   P = 0.35D + 0.25U + 0.20I + 0.20A
 */
export function computeGapPriority(scores) {
  const D = clamp1to10(scores?.decisionRelevance);
  const U = clamp1to10(scores?.uncertainty);
  const I = clamp1to10(scores?.impact);
  const A = clamp1to10(scores?.answerability);
  const P = 0.35 * D + 0.25 * U + 0.2 * I + 0.2 * A;
  return {
    scores: {
      decisionRelevance: D,
      uncertainty: U,
      impact: I,
      answerability: A,
    },
    priority: Number(P.toFixed(2)),
  };
}

const VALID_CATEGORIES = new Set(['VALIDATE', 'RESOLVE_CONTRADICTION', 'DISCOVER', 'NO_FURTHER_RESEARCH']);
const VALID_METHODS = new Set(['secondary_research', 'interview', 'survey', 'experiment', 'internal_data']);

function isMacroQuestionUnsuitableForCustomerInterview(question = '') {
  return /\b(exact\s+tam|market-wide\s+tam|total\s+addressable\s+market|global\s+market\s+size|industry\s+cagr|competitor'?s?\s+private\s+revenue|sec\s+filing)\b/i.test(
    String(question || '')
  );
}

/**
 * Deterministically guards gapCategory and recommendedMethod so:
 * - Conflicting evidence always becomes RESOLVE_CONTRADICTION
 * - Provisional evidence never becomes NO_FURTHER_RESEARCH
 * - Unknown / failed verification never becomes NO_FURTHER_RESEARCH
 * - Customers are never asked for market-wide TAM / exact industry CAGR
 */
export function enforceGapClassificationGuardrails(gap, evidenceById) {
  const linked = (gap.existingEvidenceIds || []).map((id) => evidenceById.get(id)).filter(Boolean);
  let gapCategory = VALID_CATEGORIES.has(gap.gapCategory) ? gap.gapCategory : 'DISCOVER';
  let recommendedMethod = VALID_METHODS.has(gap.recommendedMethod) ? gap.recommendedMethod : 'interview';
  let reasoning = String(gap.reasoning || '').trim();

  if (linked.some((e) => e.evidenceStatus === 'CONFLICTING')) {
    gapCategory = 'RESOLVE_CONTRADICTION';
  } else if (linked.some((e) => e.evidenceStatus === 'UNKNOWN')) {
    if (gapCategory === 'NO_FURTHER_RESEARCH') gapCategory = 'DISCOVER';
  } else if (linked.some((e) => e.evidenceStatus === 'PROVISIONAL')) {
    if (gapCategory === 'NO_FURTHER_RESEARCH') gapCategory = 'VALIDATE';
  } else if (linked.length > 0 && linked.every((e) => e.evidenceStatus === 'ESTABLISHED')) {
    gapCategory = 'NO_FURTHER_RESEARCH';
  }

  // Prevent recommending customer interviews for macro/public questions customers cannot answer
  if (recommendedMethod === 'interview' && isMacroQuestionUnsuitableForCustomerInterview(gap.question)) {
    recommendedMethod = 'secondary_research';
    reasoning = `${reasoning ? `${reasoning} ` : ''}Rerouted from interview to secondary_research (customers cannot reliably estimate market-wide TAM/industry totals).`.trim();
  }

  return { gapCategory, recommendedMethod, reasoning };
}

/**
 * Identifies prioritised information gaps using LLM reasoning + deterministic guardrails.
 * alreadyKnownSummary is ALWAYS derived deterministically from ESTABLISHED items ONLY.
 */
export async function detectInformationGaps({
  brief,
  evidenceInventory = [],
  hypotheses = [],
  contradictions = [],
}) {
  const validHypIds = new Set(hypotheses.map((h) => h.hypothesisId));
  const evidenceById = new Map(evidenceInventory.map((e) => [e.evidenceId, e]));
  const alreadyKnownSummary = buildEstablishedFindingsSummary(evidenceInventory);

  const { system, prompt } = buildInformationGapPrompt({
    brief,
    evidenceInventory,
    hypotheses,
    contradictions,
  });

  let normalized = [];

  try {
    const { data } = await callUnifiedLLM(prompt, system, {
      isJson: true,
      temperature: 0.2,
      maxTokens: 3000,
      fast: true,
    });

    const rawGaps = Array.isArray(data?.gaps) ? data.gaps : [];
    normalized = rawGaps
      .filter((g) => g && typeof g.question === 'string' && g.question.trim().length > 8)
      .map((g, idx) => {
        const { scores, priority } = computeGapPriority(g.scores);
        const existingEvidenceIds = (Array.isArray(g.existingEvidenceIds) ? g.existingEvidenceIds : []).filter((id) =>
          evidenceById.has(id)
        );
        const guarded = enforceGapClassificationGuardrails(
          { ...g, existingEvidenceIds },
          evidenceById
        );
        return InformationGapSchema.parse({
          gapId: g.gapId || `gap-${idx + 1}`,
          question: g.question.trim(),
          whyItMatters: String(g.whyItMatters || '').trim(),
          relatedHypothesisIds: (Array.isArray(g.relatedHypothesisIds) ? g.relatedHypothesisIds : []).filter((id) =>
            validHypIds.has(id)
          ),
          existingEvidenceIds,
          gapCategory: guarded.gapCategory,
          gapType: g.gapType || 'behavioural',
          recommendedMethod: guarded.recommendedMethod,
          scores,
          priority,
          reasoning: guarded.reasoning,
        });
      });
  } catch (err) {
    console.warn(`[ResearchPlanner] Information gap detection fallback: ${err.message}`);
  }

  // Fallback gaps if LLM unavailable or empty
  if (normalized.length === 0) {
    normalized = hypotheses.slice(0, 5).map((h, idx) => {
      const { scores, priority } = computeGapPriority({
        decisionRelevance: 9 - Math.min(2, idx),
        uncertainty: 8,
        impact: h.importance || 7,
        answerability: 8,
      });
      const guarded = enforceGapClassificationGuardrails(
        {
          question: `How does this manifest in participants' real workflow: "${h.statement}"?`,
          existingEvidenceIds: h.supportingEvidenceIds || [],
          gapCategory: (h.supportingEvidenceIds || []).length > 0 ? 'VALIDATE' : 'DISCOVER',
          recommendedMethod: h.validationMethod === 'secondary_research' ? 'secondary_research' : 'interview',
          reasoning: 'Fallback gap generated directly from hypothesis list.',
        },
        evidenceById
      );
      return InformationGapSchema.parse({
        gapId: `gap-${idx + 1}`,
        question: `How does this manifest in participants' real workflow: "${h.statement}"?`,
        whyItMatters: h.rationale || 'Tests a core decision hypothesis with real behavioural evidence.',
        relatedHypothesisIds: [h.hypothesisId],
        existingEvidenceIds: (h.supportingEvidenceIds || []).filter((id) => evidenceById.has(id)),
        gapCategory: guarded.gapCategory,
        gapType: h.validationMethod === 'pricing_test' ? 'economic' : 'behavioural',
        recommendedMethod: guarded.recommendedMethod,
        scores,
        priority,
        reasoning: guarded.reasoning,
      });
    });
  }

  // Deterministically ensure every CONFLICTING evidence item is covered by a RESOLVE_CONTRADICTION gap
  for (const ev of evidenceInventory) {
    if (ev.evidenceStatus !== 'CONFLICTING') continue;
    const alreadyCovered = normalized.some(
      (g) => g.gapCategory === 'RESOLVE_CONTRADICTION' && g.existingEvidenceIds.includes(ev.evidenceId)
    );
    if (!alreadyCovered) {
      const { scores, priority } = computeGapPriority({
        decisionRelevance: 9,
        uncertainty: 9,
        impact: 8,
        answerability: 7,
      });
      normalized.push(
        InformationGapSchema.parse({
          gapId: `gap-conflict-${normalized.length + 1}`,
          question: `Resolve conflicting evidence on: "${ev.claim.slice(0, 140)}"`,
          whyItMatters: ev.limitations[0] || 'Conflicting sources must be reconciled before using this claim in decisions.',
          relatedHypothesisIds: [],
          existingEvidenceIds: [ev.evidenceId],
          gapCategory: 'RESOLVE_CONTRADICTION',
          gapType: 'quantitative',
          recommendedMethod: 'secondary_research',
          scores,
          priority,
          reasoning: 'Auto-generated from CONFLICTING evidence item.',
        })
      );
    }
  }

  return {
    informationGaps: normalized.sort((a, b) => b.priority - a.priority),
    alreadyKnownSummary,
  };
}

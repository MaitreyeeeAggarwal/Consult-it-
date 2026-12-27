import { callUnifiedLLM } from '../llmRouter.js';
import { buildHypothesisPrompt } from '../../prompts/hypothesisPrompt.js';
import { HypothesisSchema } from './researchPlannerSchemas.js';

function clampScore(n, fallback = 7) {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(10, Math.round(num)));
}

/**
 * Generates testable, falsifiable hypotheses from the research brief and
 * secondary evidence inventory. All hypotheses start strictly as "untested".
 */
export async function generateHypotheses({ brief, evidenceInventory = [], existingHypotheses = [] }) {
  const validEvidenceIds = new Set(evidenceInventory.map((e) => e.evidenceId));
  const { system, prompt } = buildHypothesisPrompt({ brief, evidenceInventory, existingHypotheses });

  try {
    const { data } = await callUnifiedLLM(prompt, system, {
      isJson: true,
      temperature: 0.25,
      maxTokens: 2500,
      fast: true,
    });

    const rawList = Array.isArray(data?.hypotheses) ? data.hypotheses : [];
    const normalized = rawList
      .filter((h) => h && typeof h.statement === 'string' && h.statement.trim().length > 8)
      .map((h, idx) =>
        HypothesisSchema.parse({
          hypothesisId: h.hypothesisId || `hyp-${idx + 1}`,
          statement: h.statement.trim(),
          rationale: String(h.rationale || '').trim(),
          supportingEvidenceIds: (Array.isArray(h.supportingEvidenceIds) ? h.supportingEvidenceIds : []).filter((id) =>
            validEvidenceIds.has(id)
          ),
          contradictingEvidenceIds: (Array.isArray(h.contradictingEvidenceIds) ? h.contradictingEvidenceIds : []).filter((id) =>
            validEvidenceIds.has(id)
          ),
          // Critical rule: hypotheses from planning are NEVER pre-marked supported/contradicted
          status: 'untested',
          importance: clampScore(h.importance, 7),
          validationMethod: h.validationMethod || 'behavioural_interview',
        })
      );

    if (normalized.length > 0) return normalized;
  } catch (err) {
    console.warn(`[ResearchPlanner] Hypothesis generation fallback: ${err.message}`);
  }

  // Deterministic fallback when LLM unavailable
  const fallbackStatements = existingHypotheses.length > 0
    ? existingHypotheses
    : [
        `Target customers experience a recurring, costly bottleneck related to: ${brief.objective}`,
        'Existing tools or manual workarounds leave a high-priority unmet need that drives extra effort or errors.',
        'Target buyers currently pay for adjacent tools or services to address part of this workflow.',
      ];

  return fallbackStatements.map((statement, idx) =>
    HypothesisSchema.parse({
      hypothesisId: `hyp-${idx + 1}`,
      statement,
      rationale: 'Generated as a testable planning assumption (LLM unavailable during planning step).',
      supportingEvidenceIds: [],
      contradictingEvidenceIds: [],
      status: 'untested',
      importance: Math.max(5, 9 - idx),
      validationMethod: 'behavioural_interview',
    })
  );
}

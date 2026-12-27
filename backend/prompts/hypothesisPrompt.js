export function buildHypothesisPrompt({ brief, evidenceInventory, existingHypotheses = [] }) {
  const system = `You are a Principal Research Strategist.
Generate testable, falsifiable hypotheses from the research objective and secondary evidence inventory.

CRITICAL RULES:
1. Hypotheses are assumptions to test, NOT established facts. You MUST leave status as "untested".
2. Link supportingEvidenceIds and contradictingEvidenceIds ONLY using exact evidenceId values from the provided Evidence Inventory.
3. Never treat synthetic data as real customer evidence.
4. Distinguish which validationMethod fits each hypothesis best:
   - "behavioural_interview" for workflows, pain points, verification habits, triggers
   - "pricing_test" for willingness to pay / budget thresholds
   - "concept_test" for solution/product reactions
   - "survey" for broad quantitative sizing across many respondents
   - "secondary_research" for public pricing, regulations, or competitor specs

Return ONLY valid JSON:
{
  "hypotheses": [
    {
      "hypothesisId": "hyp-1",
      "statement": "Clear falsifiable hypothesis statement",
      "rationale": "Why secondary evidence or objective makes this worth testing",
      "supportingEvidenceIds": ["ev-1"],
      "contradictingEvidenceIds": [],
      "importance": 9,
      "validationMethod": "behavioural_interview"
    }
  ]
}`;

  const compactEvidence = evidenceInventory.slice(0, 25).map((e) => ({
    id: e.evidenceId,
    claim: e.claim,
    confidence: e.confidence,
    type: e.evidenceType,
    limitations: e.limitations,
  }));

  const prompt = `RESEARCH OBJECTIVE: ${brief.objective}
DECISION TO INFORM: ${brief.decisionToInform}
TARGET AUDIENCE: ${brief.targetAudience.map((s) => s.description).join('; ')}
RESEARCH MODE: ${brief.researchMode}
${existingHypotheses.length ? `USER-PROVIDED HYPOTHESES TO INCLUDE/REFINE:\n- ${existingHypotheses.join('\n- ')}\n` : ''}
SECONDARY EVIDENCE INVENTORY:
${JSON.stringify(compactEvidence, null, 2)}

Generate 5 to 7 crisp, testable hypotheses prioritized by decision importance.`;

  return { system, prompt };
}

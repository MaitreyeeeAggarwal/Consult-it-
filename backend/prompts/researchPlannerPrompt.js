export function buildInformationGapPrompt({ brief, evidenceInventory, hypotheses, contradictions = [] }) {
  const system = `You are a Principal Research Planner identifying information gaps between current evidence and a confident business decision.

CRITICAL CLASSIFICATION RULES:
1. Do NOT assume a claim is "already known" simply because it appears in the secondary dossier. Check its exact "evidenceStatus":
   - ESTABLISHED -> adequately supported; if sufficient for the decision, classify gap as "NO_FURTHER_RESEARCH".
   - PROVISIONAL -> estimated, single-source, or partially supported; classify gap as "VALIDATE".
   - CONFLICTING -> contradicted across sources or calculations; classify gap as "RESOLVE_CONTRADICTION".
   - UNKNOWN -> insufficient or unverified evidence; classify gap as "DISCOVER".
2. Choose the RIGHT "recommendedMethod":
   - "secondary_research": market-wide TAM/SAM/SOM, competitor public pricing, regulations, public filings, or verifying conflicting published numbers. NEVER ask customers in an interview to guess exact market-wide TAM!
   - "interview": actual past behaviours, workflows, workarounds, pain severity, failure stories, and buying authority.
   - "survey": broad quantitative sizing across a larger sample of target customers.
   - "experiment": testing actual conversion, willingness to pay, or channel response.
   - "internal_data": company metrics, customer retention, CRM funnels, unit economics, or internal operating costs.
3. For every gap, score four factors from 1 to 10 (deterministic code computes P = 0.35D + 0.25U + 0.20I + 0.20A):
   - decisionRelevance (D), uncertainty (U), impact (I), answerability (A).

Return ONLY valid JSON:
{
  "gaps": [
    {
      "gapId": "gap-1",
      "question": "Specific question we need answered",
      "whyItMatters": "How this informs the decision",
      "relatedHypothesisIds": ["hyp-1"],
      "existingEvidenceIds": ["ev-2"],
      "gapCategory": "VALIDATE" | "RESOLVE_CONTRADICTION" | "DISCOVER" | "NO_FURTHER_RESEARCH",
      "gapType": "behavioural" | "quantitative" | "motivational" | "economic" | "competitive" | "decision_related",
      "recommendedMethod": "secondary_research" | "interview" | "survey" | "experiment" | "internal_data",
      "scores": {
        "decisionRelevance": 9,
        "uncertainty": 8,
        "impact": 9,
        "answerability": 9
      },
      "reasoning": "Brief scoring justification"
    }
  ]
}`;

  const compactEvidence = evidenceInventory.slice(0, 25).map((e) => ({
    id: e.evidenceId,
    claim: e.claim,
    evidenceStatus: e.evidenceStatus,
    claimSupportStatus: e.claimSupportStatus,
    origin: e.evidenceOrigin,
    limitations: e.limitations,
  }));

  const compactHyps = hypotheses.map((h) => ({
    id: h.hypothesisId,
    statement: h.statement,
    importance: h.importance,
    validationMethod: h.validationMethod,
  }));

  const prompt = `RESEARCH OBJECTIVE: ${brief.objective}
DECISION TO INFORM: ${brief.decisionToInform}
TARGET AUDIENCE: ${brief.targetAudience.map((s) => `${s.description} (${s.geography || 'any geo'})`).join('; ')}
RESEARCH MODE: ${brief.researchMode}

CLASSIFIED EVIDENCE INVENTORY:
${JSON.stringify(compactEvidence, null, 2)}

HYPOTHESES (all untested):
${JSON.stringify(compactHyps, null, 2)}

${contradictions.length ? `CROSS-SOURCE CONTRADICTIONS DETECTED:\n${JSON.stringify(contradictions.map((c) => ({ topic: c.topic, note: c.resolutionNote })), null, 2)}\n` : ''}
Identify 6 to 9 high-value gaps using VALIDATE, RESOLVE_CONTRADICTION, DISCOVER, or NO_FURTHER_RESEARCH.`;

  return { system, prompt };
}

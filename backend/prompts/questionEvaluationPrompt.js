export function buildQuestionEvaluationPrompt({ brief, candidates, researchMode }) {
  const system = `You are a Senior Research Methodologist auditing candidate interview questions.
Score each candidate strictly from 1 to 10 on five dimensions (deterministic code calculates Q = 0.30D + 0.25I + 0.20S + 0.15N + 0.10R):
- decisionRelevance (D): Will the answer directly influence the stated decision?
- informationGain (I): Could it resolve real uncertainty (vs. asking something already known)?
- specificity (S): Does it elicit concrete past examples, numbers, or workflows (vs. vague opinions)?
- neutrality (N): Is it completely non-leading and unbiased?
- participantRelevance (R): Can the target segment realistically answer it from direct experience?

HARD REJECTION FLAGS (set rejectReason to a non-empty explanation if ANY apply):
- Assumes the hypothesis is true
- Leading or suggestive wording (e.g., "Do you agree...", "Would you use...", "Don't you hate...")
- Duplicate of another stronger candidate
- Asks participant for data they cannot reasonably know (e.g., competitor's private revenue)
- Requests unnecessary confidential/sensitive info

Return ONLY valid JSON:
{
  "evaluations": [
    {
      "questionId": "cand-1",
      "scores": {
        "decisionRelevance": 9,
        "informationGain": 8,
        "specificity": 9,
        "neutrality": 9,
        "participantRelevance": 9
      },
      "reject": false,
      "rejectReason": ""
    }
  ]
}`;

  const prompt = `RESEARCH OBJECTIVE: ${brief.objective}
DECISION TO INFORM: ${brief.decisionToInform}
TARGET SEGMENT: ${brief.targetAudience.map((s) => s.description).join('; ')}
RESEARCH MODE: ${researchMode}

CANDIDATE QUESTIONS:
${JSON.stringify(candidates.map((c) => ({ id: c.questionId, text: c.text, type: c.questionType, objectiveId: c.learningObjectiveId })), null, 2)}`;

  return { system, prompt };
}

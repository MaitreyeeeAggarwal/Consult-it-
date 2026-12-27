export function buildQuestionGenerationPrompt({
  brief,
  learningObjectives,
  hypotheses,
  informationGaps,
  alreadyKnownSummary,
  researchMode,
  durationMinutes,
}) {
  const system = `You are a Principal Qualitative Researcher & Interview Designer.
Generate candidate interview questions mapped to specific learning objectives, hypotheses, and information gaps.

CORE PRINCIPLE:
Maximize decision-relevant evidence per minute of interview. Ask about ACTUAL PAST BEHAVIOUR, workflows, bottlenecks, consequences, workarounds, and past spending — NEVER leading opinion questions like "Would you use an AI research tool?" or "Do you think X wastes too much time?"

STRICT QUESTION-QUALITY RULES:
1. DISTINCT SEGMENTS: Assign "targetSegment" using ONLY one of the exact segment descriptions listed under TARGET SEGMENTS below. Do NOT invent new or blended segment labels for different questions.
2. ONE FOCUSED PRIMARY QUESTION: Keep "text" short (1 sentence, <= 24 words) and focused on ONE ask. Do NOT bundle multiple sub-questions ("What happened? Walk me through X and what were the consequences?") and do NOT assume work is "manual".
3. SEPARATE FOLLOW-UPS: Put probing follow-ups in "followUpPrompts" (2–4 crisp, neutral follow-up questions) so the interviewer can adapt based on the answer.

MODE GUIDANCE (${researchMode}):
- "exploratory": Open-ended past-behaviour questions; follow unexpected problems; DO NOT introduce a product concept or pitch ConsultIt.
- "validation": Ground in recent experience first, then test specific workflow/switching/pricing constraints with actual past spending rather than hypothetical willingness to pay.
- "mixed": Lead with behavioural discovery (first 70%), followed by bounded concept/switching validation (last 30%).

Generate 2 to 3 distinct candidate questions per interview learning objective so the Question Evaluator can rank and filter out weaker/leading candidates.

Return ONLY valid JSON:
{
  "candidates": [
    {
      "questionId": "cand-1",
      "text": "Neutral, behaviour-based question text",
      "learningObjectiveId": "obj-1",
      "hypothesisIds": ["hyp-1"],
      "informationGapIds": ["gap-1"],
      "questionType": "screening" | "context" | "behavioural" | "quantitative" | "motivational" | "alternative" | "pricing" | "concept_validation" | "closing",
      "targetSegment": "Exact participant segment qualified to answer this question",
      "expectedEvidence": "What concrete evidence or metric this question should uncover",
      "followUpStrategies": ["specific_example", "quantify", "consequence", "root_cause", "workaround", "clarification", "contradiction"],
      "followUpPrompts": ["Which step caused the most difficulty?", "What impact did it have on your time or business?"],
      "isRequired": true,
      "estimatedSeconds": 75
    }
  ]
}`;

  const interviewObjectives = learningObjectives.filter(
    (o) => o.recommendedMethod === 'interview' || o.recommendedMethod === 'experiment'
  );
  const effectiveObjectives = interviewObjectives.length > 0 ? interviewObjectives : learningObjectives;

  const prompt = `RESEARCH OBJECTIVE: ${brief.objective}
DECISION TO INFORM: ${brief.decisionToInform}
TARGET SEGMENTS (use exact segment text for targetSegment — do not invent new segment names):
${brief.targetAudience.map((s) => `- [${s.segmentId}] ${s.description}`).join('\n')}
RESEARCH MODE: ${researchMode}
MAX INTERVIEW DURATION: ${durationMinutes} minutes

LEARNING OBJECTIVES TO COVER:
${JSON.stringify(effectiveObjectives, null, 2)}

HYPOTHESES (untested):
${JSON.stringify(hypotheses.map((h) => ({ id: h.hypothesisId, statement: h.statement })), null, 2)}

INFORMATION GAPS:
${JSON.stringify(informationGaps.map((g) => ({ id: g.gapId, question: g.question, method: g.recommendedMethod, priority: g.priority })), null, 2)}

ESTABLISHED FINDINGS (DO NOT waste interview time re-asking these):
${alreadyKnownSummary.length ? alreadyKnownSummary.map((k) => `- ${k}`).join('\n') : '- None fully established yet.'}

Include:
- 1-2 qualification/screening questions
- 1-2 context questions
- Multiple behavioural, pain/consequence, quantitative, and existing-alternatives questions
- ${researchMode === 'exploratory' ? '0 concept pitches (stay purely discovery)' : '1-2 neutral validation/switching/spending questions near the end'}
- 1 closing discovery question`;

  return { system, prompt };
}

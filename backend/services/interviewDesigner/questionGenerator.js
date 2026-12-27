import { callUnifiedLLM } from '../llmRouter.js';
import { buildQuestionGenerationPrompt } from '../../prompts/questionGenerationPrompt.js';

/**
 * Step A: Question Candidate Generator
 * Produces multiple candidate interview questions mapped to learning objectives,
 * hypotheses, and information gaps (respecting exploratory vs. validation mode).
 */
export async function generateQuestionCandidates({
  blueprint,
  researchMode,
  durationMinutes,
}) {
  const { brief, learningObjectives, hypotheses, informationGaps, alreadyKnownSummary } = blueprint;
  const { system, prompt } = buildQuestionGenerationPrompt({
    brief,
    learningObjectives,
    hypotheses,
    informationGaps,
    alreadyKnownSummary: alreadyKnownSummary || [],
    researchMode,
    durationMinutes,
  });

  try {
    const { data } = await callUnifiedLLM(prompt, system, {
      isJson: true,
      temperature: 0.25,
      maxTokens: 4200,
    });

    const rawCandidates = Array.isArray(data?.candidates) ? data.candidates : [];
    const valid = rawCandidates.filter(
      (c) => c && typeof c.text === 'string' && c.text.trim().length > 10
    );
    if (valid.length > 0) {
      return valid.map((c, idx) => ({
        questionId: c.questionId || `cand-${idx + 1}`,
        text: c.text.trim(),
        learningObjectiveId: c.learningObjectiveId || learningObjectives[0]?.objectiveId || '',
        hypothesisIds: Array.isArray(c.hypothesisIds) ? c.hypothesisIds : [],
        informationGapIds: Array.isArray(c.informationGapIds) ? c.informationGapIds : [],
        questionType: c.questionType || 'behavioural',
        expectedEvidence: String(c.expectedEvidence || '').trim(),
        followUpStrategies: Array.isArray(c.followUpStrategies) && c.followUpStrategies.length > 0
          ? c.followUpStrategies
          : ['specific_example', 'quantify'],
        followUpPrompts: Array.isArray(c.followUpPrompts)
          ? c.followUpPrompts.map((p) => String(p || '').trim()).filter(Boolean).slice(0, 4)
          : [],
        // Normalize targetSegment strictly to one of the brief's defined segments (Issue A)
        targetSegment: (() => {
          const validSegments = brief.targetAudience.map((s) => s.description);
          const candidateSeg = String(c.targetSegment || '').trim().toLowerCase();
          const matched = validSegments.find(
            (seg) => seg.toLowerCase() === candidateSeg || candidateSeg.includes(seg.toLowerCase())
          );
          return matched || validSegments[0] || '';
        })(),
        isRequired: Boolean(c.isRequired),
        estimatedSeconds: Number(c.estimatedSeconds) > 0 ? Math.round(Number(c.estimatedSeconds)) : 75,
      }));
    }
  } catch (err) {
    console.warn(`[InterviewDesigner] Candidate generation fallback: ${err.message}`);
  }

  // Deterministic behavioural fallback guide if LLM unavailable
  return [
    {
      questionId: 'cand-1',
      text: 'What kind of projects or responsibilities make up most of your work today?',
      learningObjectiveId: learningObjectives[0]?.objectiveId || '',
      hypothesisIds: [],
      informationGapIds: [],
      questionType: 'context',
      expectedEvidence: 'Role, seniority, client/project scope.',
      followUpStrategies: ['clarification'],
      isRequired: true,
      estimatedSeconds: 60,
    },
    {
      questionId: 'cand-2',
      text: 'Walk me through the last time you dealt with this workflow from start to finish.',
      learningObjectiveId: learningObjectives[0]?.objectiveId || '',
      hypothesisIds: hypotheses[0] ? [hypotheses[0].hypothesisId] : [],
      informationGapIds: informationGaps[0] ? [informationGaps[0].gapId] : [],
      questionType: 'behavioural',
      expectedEvidence: 'Actual sequence of steps, tools, and handoffs.',
      followUpStrategies: ['specific_example', 'workaround'],
      isRequired: true,
      estimatedSeconds: 90,
    },
    {
      questionId: 'cand-3',
      text: 'Which part of that process took the most time or caused the biggest setback? What happened because of it?',
      learningObjectiveId: learningObjectives[0]?.objectiveId || '',
      hypothesisIds: hypotheses[0] ? [hypotheses[0].hypothesisId] : [],
      informationGapIds: [],
      questionType: 'quantitative',
      expectedEvidence: 'Bottleneck frequency, time cost, and business consequences.',
      followUpStrategies: ['quantify', 'consequence'],
      isRequired: true,
      estimatedSeconds: 90,
    },
    {
      questionId: 'cand-4',
      text: 'What tools or services do you currently pay for to handle parts of this process?',
      learningObjectiveId: learningObjectives[1]?.objectiveId || learningObjectives[0]?.objectiveId || '',
      hypothesisIds: [],
      informationGapIds: [],
      questionType: 'alternative',
      expectedEvidence: 'Existing paid alternatives and budget behavior.',
      followUpStrategies: ['workaround', 'quantify'],
      isRequired: true,
      estimatedSeconds: 75,
    },
    {
      questionId: 'cand-5',
      text: 'Is there anything important about your workflow or challenges that I have not asked about yet?',
      learningObjectiveId: '',
      hypothesisIds: [],
      informationGapIds: [],
      questionType: 'closing',
      expectedEvidence: 'Unanticipated topics and edge cases.',
      followUpStrategies: ['specific_example'],
      isRequired: true,
      estimatedSeconds: 60,
    },
  ];
}

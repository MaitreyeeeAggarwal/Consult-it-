import assert from 'node:assert/strict';
import { decideNextInterviewTurn } from '../services/interviewDesigner/adaptiveQuestionEngine.js';
import { detectLeadingOrDuplicateIssue } from '../services/interviewDesigner/questionEvaluator.js';
import { assembleInterviewGuide } from '../services/interviewDesigner/interviewGuideAssembler.js';

const baseState = {
  campaignId: 'camp_test',
  interviewId: 'int_test',
  participantProfile: { role: 'Mortgage Broker', segmentId: 'seg-1' },
  interviewGuide: [
    {
      questionId: 'q-1',
      text: 'Walk me through a recent compliance process that was difficult.',
      phase: 'behaviour',
      learningObjectiveId: 'obj-1',
      questionType: 'behavioural',
      expectedEvidence: 'Workflow steps and friction',
      priority: 9,
      isRequired: true,
      estimatedSeconds: 75,
      followUpStrategies: ['specific_example', 'consequence'],
      followUpPrompts: ['Which step caused the most difficulty?'],
      status: 'pending',
      evidence: [],
    },
    {
      questionId: 'q-2',
      text: 'Which tools or services do you currently pay for?',
      phase: 'alternatives',
      learningObjectiveId: 'obj-2',
      questionType: 'alternative',
      expectedEvidence: 'Existing paid tools',
      priority: 8,
      isRequired: true,
      estimatedSeconds: 75,
      followUpStrategies: ['quantify'],
      followUpPrompts: [],
      status: 'pending',
      evidence: [],
    },
    {
      questionId: 'q-3',
      text: 'Is there anything else about your workflow we have not covered?',
      phase: 'closing',
      learningObjectiveId: 'obj-3',
      questionType: 'closing',
      expectedEvidence: 'Unanticipated topics',
      priority: 6,
      isRequired: true,
      estimatedSeconds: 60,
      followUpStrategies: ['specific_example'],
      followUpPrompts: [],
      status: 'pending',
      evidence: [],
    },
  ],
  conversationHistory: [
    { role: 'agent', text: 'Walk me through a recent compliance process that was difficult.', timestamp: '2026-12-27T10:00:00Z' },
  ],
  learningObjectives: [
    { objectiveId: 'obj-1', description: 'Understand compliance friction', status: 'unanswered' },
    { objectiveId: 'obj-2', description: 'Identify paid tools', status: 'unanswered' },
    { objectiveId: 'obj-3', description: 'Capture missed topics', status: 'unanswered' },
  ],
  hypotheses: [
    { hypothesisId: 'hyp-1', statement: 'Manual verification is the biggest bottleneck', rationale: '', supportingEvidenceIds: [], contradictingEvidenceIds: [], status: 'untested', importance: 9, validationMethod: 'behavioural_interview' },
  ],
  answeredQuestionIds: ['q-1'],
  discoveredTopics: [],
  remainingTimeSeconds: 600,
  questionsAsked: 1,
};

// Test 1: Participant gives an unexpected answer -> Agent asks relevant follow-up & keeps verbatim transcript quotes only
{
  const mockLlm = async () => ({
    data: {
      action: 'ask_followup',
      nextQuestion: 'You mentioned lender portal outages delayed settlement—how often does that happen?',
      linkedObjectiveIds: ['obj-1'],
      reason: 'Unexpected bottleneck discovered outside original script.',
      answerQuality: 'useful',
      newEvidence: [
        {
          claim: 'Lender portal outages caused settlement delays',
          supportingQuote: 'lender portal outages delayed two settlements',
          evidenceType: 'experience',
          confidence: 'high',
        },
        {
          claim: 'Fabricated claim not in transcript',
          supportingQuote: 'this sentence was never said by the participant',
          evidenceType: 'opinion',
          confidence: 'high',
        },
      ],
      objectiveUpdates: [{ objectiveId: 'obj-1', status: 'partial' }],
    },
  });

  const turn = await decideNextInterviewTurn({
    state: baseState,
    latestAnswer: 'Actually our biggest issue was that lender portal outages delayed two settlements last month.',
    llmCaller: mockLlm,
  });

  assert.equal(turn.action, 'ask_followup');
  assert.ok(turn.nextQuestion.includes('portal outages'));
  // Transcript traceability check: only the verbatim quote survives!
  assert.equal(turn.newEvidence.length, 1);
  assert.equal(turn.newEvidence[0].supportingQuote, 'lender portal outages delayed two settlements');
}

// Test 2: Participant already answered a later question -> Agent skips unnecessary repetition
{
  const mockLlm = async () => ({
    data: {
      action: 'ask_next_question',
      nextQuestion: 'Which tools or services do you currently pay for?',
      linkedObjectiveIds: ['obj-2'],
      reason: 'Move to Q2',
      answerQuality: 'very_useful',
      newEvidence: [
        {
          claim: 'Pays for BrokerEngine and Xero',
          supportingQuote: 'we already pay for BrokerEngine and Xero',
          evidenceType: 'behaviour',
          confidence: 'high',
        },
      ],
      objectiveUpdates: [{ objectiveId: 'obj-2', status: 'satisfied' }],
    },
  });

  const turn = await decideNextInterviewTurn({
    state: baseState,
    latestAnswer: 'For tracking everything we already pay for BrokerEngine and Xero.',
    llmCaller: mockLlm,
  });

  // Deterministic guardrail must skip q-2 (obj-2 now satisfied) and advance to q-3!
  assert.equal(turn.nextQuestion, 'Is there anything else about your workflow we have not covered?');
  assert.ok(turn.reason.includes('Skipped repeated question'));
}

// Test 3: Participant contradicts a hypothesis -> Agent investigates instead of defending it
{
  const mockLlm = async () => ({
    data: {
      action: 'ask_followup',
      nextQuestion: 'Interesting—what makes verification fast and low-effort in your setup?',
      linkedObjectiveIds: ['obj-1'],
      reason: 'Contradicts hyp-1; investigate neutrally without defending the hypothesis.',
      answerQuality: 'very_useful',
      newEvidence: [
        {
          claim: 'Verification is fast and rarely causes errors',
          supportingQuote: 'verification takes maybe five minutes',
          evidenceType: 'behaviour',
          confidence: 'high',
        },
      ],
      objectiveUpdates: [{ objectiveId: 'obj-1', status: 'partial' }],
    },
  });

  const turn = await decideNextInterviewTurn({
    state: baseState,
    latestAnswer: 'Honestly verification takes maybe five minutes, it is not a problem at all.',
    llmCaller: mockLlm,
  });

  assert.equal(turn.action, 'ask_followup');
  assert.ok(!/don'?t you think|actually most/i.test(turn.nextQuestion));
  assert.equal(turn.newEvidence.length, 1);
}

// Test 4: LLM fails during a call -> Agent falls back to a safe approved question
{
  const failingLlm = async () => {
    throw new Error('TimeoutError: Gemini timed out');
  };

  const turn = await decideNextInterviewTurn({
    state: baseState,
    latestAnswer: 'We spend a bit of time on checking documents.',
    llmCaller: failingLlm,
  });

  assert.equal(turn.action, 'ask_next_question');
  assert.equal(turn.nextQuestion, 'Which tools or services do you currently pay for?');
  assert.ok(turn.reason.includes('fell back to next approved question'));
}

// Test 5: Overloaded question & manual assumption rejection (Issue B)
{
  const seen = new Set();
  assert.ok(
    detectLeadingOrDuplicateIssue(
      'What compliance requirement have you found most difficult to satisfy manually? Walk me through the failure points and what the consequences were.',
      seen
    )
  );
  assert.equal(
    detectLeadingOrDuplicateIssue(
      'Think about a recent compliance process that was particularly difficult. What happened?',
      seen
    ),
    null
  );
}

// Test 6: Duration budget reserves follow-up buffer time honestly (Issue C)
{
  const assembled = assembleInterviewGuide({
    acceptedCandidates: [
      {
        questionId: 'c1',
        text: 'Walk me through a recent difficult case.',
        questionType: 'behavioural',
        learningObjectiveId: 'obj-1',
        priority: 9,
        estimatedSeconds: 75,
        followUpPrompts: ['Which step was hardest?', 'What impact did it have?'],
      },
    ],
    learningObjectives: [{ objectiveId: 'obj-1', priority: 9 }],
    durationMinutes: 15,
  });
  // 60s intro + 75s base + 2*45s follow-up buffer = 225s
  assert.equal(assembled.estimatedTotalSeconds, 225);
}

console.log('ALL_ADAPTIVE_INTERVIEW_AND_CAMPAIGN_CHECKS_PASSED');

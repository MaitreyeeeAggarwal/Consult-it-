import { z } from 'zod';
import { HypothesisSchema, ResearchModeEnum } from '../researchPlanner/researchPlannerSchemas.js';

export const QuestionTypeEnum = z.enum([
  'screening',
  'context',
  'behavioural',
  'quantitative',
  'motivational',
  'alternative',
  'pricing',
  'concept_validation',
  'closing',
]);

export const FollowUpStrategyEnum = z.enum([
  'specific_example',
  'quantify',
  'consequence',
  'root_cause',
  'workaround',
  'clarification',
  'contradiction',
]);

export const QuestionEvaluationScoresSchema = z.object({
  decisionRelevance: z.number().min(1).max(10),
  informationGain: z.number().min(1).max(10),
  specificity: z.number().min(1).max(10),
  neutrality: z.number().min(1).max(10),
  participantRelevance: z.number().min(1).max(10),
});

export const InterviewQuestionSchema = z.object({
  questionId: z.string().min(1),
  text: z.string().min(1),
  phase: z
    .enum(['introduction', 'qualification', 'behaviour', 'pain_points', 'alternatives', 'validation', 'closing'])
    .optional()
    .default('behaviour'),
  learningObjectiveId: z.string().default(''),
  hypothesisIds: z.array(z.string()).default([]),
  informationGapIds: z.array(z.string()).default([]),
  targetSegment: z.string().default(''),
  questionType: QuestionTypeEnum.catch('behavioural'),
  expectedEvidence: z.string().default(''),
  priority: z.number().min(1).max(10).default(7),
  qualityScores: QuestionEvaluationScoresSchema.optional(),
  isRequired: z.boolean().default(false),
  estimatedSeconds: z.number().int().positive().optional().default(75),
  followUpStrategies: z.array(FollowUpStrategyEnum).default(['specific_example', 'quantify']),
  followUpPrompts: z.array(z.string()).optional().default([]),
  status: z.enum(['pending', 'asked', 'answered', 'skipped']).optional().default('pending'),
  evidence: z.array(z.string()).optional().default([]),
});

export const RejectedQuestionSchema = z.object({
  questionId: z.string(),
  text: z.string(),
  reason: z.string(),
  qualityScore: z.number().optional(),
});

export const InterviewPlanSchema = z.object({
  planId: z.string().min(1),
  researchPlanId: z.string().min(1),
  projectId: z.string().min(1),
  version: z.number().int().positive().default(1),
  status: z.enum(['draft', 'approved', 'archived']).default('draft'),
  researchMode: ResearchModeEnum.default('mixed'),
  learningObjectives: z.array(
    z.object({
      objectiveId: z.string(),
      description: z.string(),
      priority: z.number(),
    })
  ),
  participantSegments: z.array(
    z.object({
      segmentId: z.string(),
      description: z.string(),
      screeningQuestions: z.array(z.string()),
      targetCount: z.number(),
    })
  ),
  interviewGuide: z.array(InterviewQuestionSchema),
  rejectedCandidates: z.array(RejectedQuestionSchema).default([]),
  durationMinutes: z.number().int().positive(),
  estimatedTotalSeconds: z.number().int().nonnegative().optional().default(0),
  consentRequirements: z.object({
    discloseAi: z.boolean().default(true),
    recordingConsent: z.boolean().default(true),
    allowOptOut: z.boolean().default(true),
  }),
  completionCriteria: z.object({
    requiredObjectives: z.array(z.string()),
    minUsefulEvidenceItems: z.number().int().positive(),
    maxDurationMinutes: z.number().int().positive(),
  }),
  sourceDossierVersion: z.string().default('v1'),
  approvedAt: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

// Phase 3 Adaptive Engine Contracts (ready for live voice/chat integration)
export const InterviewStateSchema = z.object({
  campaignId: z.string(),
  interviewId: z.string(),
  participantProfile: z.object({
    role: z.string().optional(),
    segmentId: z.string().optional(),
    companyType: z.string().optional(),
    experienceYears: z.number().optional(),
  }),
  interviewGuide: z.array(InterviewQuestionSchema),
  conversationHistory: z.array(
    z.object({
      role: z.enum(['agent', 'participant']),
      text: z.string(),
      timestamp: z.string(),
    })
  ),
  learningObjectives: z.array(
    z.object({
      objectiveId: z.string(),
      description: z.string(),
      status: z.enum(['unanswered', 'partial', 'satisfied', 'unresolved']),
    })
  ),
  hypotheses: z.array(HypothesisSchema),
  answeredQuestionIds: z.array(z.string()),
  discoveredTopics: z.array(z.string()),
  remainingTimeSeconds: z.number(),
  questionsAsked: z.number(),
});

export const NextTurnSchema = z.object({
  action: z.enum(['ask_followup', 'ask_next_question', 'explore_new_topic', 'clarify_answer', 'end_interview']),
  nextQuestion: z.string().optional(),
  linkedObjectiveIds: z.array(z.string()),
  reason: z.string(),
  answerQuality: z.enum(['insufficient', 'partial', 'useful', 'very_useful']),
  newEvidence: z.array(
    z.object({
      claim: z.string(),
      supportingQuote: z.string(),
      evidenceType: z.enum(['behaviour', 'opinion', 'quantitative', 'experience']),
      confidence: z.enum(['low', 'medium', 'high']),
    })
  ),
  objectiveUpdates: z.array(
    z.object({
      objectiveId: z.string(),
      status: z.enum(['unanswered', 'partial', 'satisfied', 'unresolved']),
    })
  ),
});

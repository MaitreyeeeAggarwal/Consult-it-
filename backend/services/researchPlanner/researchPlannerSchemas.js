import { z } from 'zod';

export const ResearchModeEnum = z.enum(['exploratory', 'validation', 'mixed']);

export const TargetSegmentSchema = z.object({
  segmentId: z.string().min(1),
  description: z.string().min(1),
  geography: z.string().optional().default(''),
  inclusionCriteria: z.array(z.string()).default([]),
  exclusionCriteria: z.array(z.string()).default([]),
});

export const ResearchBriefSchema = z.object({
  projectId: z.string().min(1),
  objective: z.string().min(1),
  decisionToInform: z.string().min(1),
  targetAudience: z.array(TargetSegmentSchema).min(1),
  constraints: z
    .object({
      maxInterviewDurationMinutes: z.number().int().positive().optional().default(15),
      desiredParticipantCount: z.number().int().positive().optional().default(10),
      budget: z.number().nonnegative().optional(),
      deadline: z.string().optional(),
    })
    .optional(),
  researchMode: ResearchModeEnum.default('mixed'),
});

export const EvidenceStatusEnum = z.enum([
  'ESTABLISHED',
  'PROVISIONAL',
  'CONFLICTING',
  'UNKNOWN',
]);

export const SourceAuthorityEnum = z.enum([
  'primary_official',
  'institutional_report',
  'reputable_news',
  'company_disclosed',
  'reference',
  'web_unverified',
  'none',
]);

export const SourceRelevanceEnum = z.enum(['direct', 'indirect', 'tangential', 'none']);

export const ClaimSupportStatusEnum = z.enum([
  'directly_supported',
  'partially_supported',
  'unsupported',
  'contradicted',
  'estimate_or_assumption',
  'unverified_due_to_failure',
  'missing_verification',
]);

export const EvidenceItemSchema = z.object({
  evidenceId: z.string().min(1),
  claim: z.string().min(1),
  sourceIds: z.array(z.string()).default([]),
  exactPassages: z.array(z.string()).default([]),
  evidenceType: z
    .enum([
      'market_report',
      'company_data',
      'customer_review',
      'survey',
      'interview',
      'news',
      'financial_data',
      'other',
    ])
    .catch('other'),
  evidenceOrigin: z.enum(['secondary', 'real_primary', 'synthetic']).catch('secondary'),
  evidenceStatus: EvidenceStatusEnum.default('UNKNOWN'),
  sourceRelevance: SourceRelevanceEnum.default('none'),
  sourceAuthority: SourceAuthorityEnum.default('none'),
  claimSupportStatus: ClaimSupportStatusEnum.default('missing_verification'),
  verificationStatus: z.string().default('unverified'),
  confidence: z.enum(['high', 'medium', 'low', 'unknown']).catch('unknown'),
  geography: z.string().optional().default(''),
  timePeriod: z.string().optional().default(''),
  methodology: z.string().optional().default(''),
  calculationModelId: z.string().optional().default(''),
  limitations: z.array(z.string()).default([]),
});

export const HypothesisSchema = z.object({
  hypothesisId: z.string().min(1),
  statement: z.string().min(1),
  rationale: z.string().default(''),
  supportingEvidenceIds: z.array(z.string()).default([]),
  contradictingEvidenceIds: z.array(z.string()).default([]),
  status: z
    .enum(['untested', 'partially_supported', 'supported', 'contradicted', 'inconclusive'])
    .default('untested'),
  importance: z.number().min(1).max(10).default(7),
  validationMethod: z
    .enum(['behavioural_interview', 'survey', 'pricing_test', 'concept_test', 'secondary_research'])
    .catch('behavioural_interview'),
});

export const GapScoresSchema = z.object({
  decisionRelevance: z.number().min(1).max(10),
  uncertainty: z.number().min(1).max(10),
  impact: z.number().min(1).max(10),
  answerability: z.number().min(1).max(10),
});

export const GapCategoryEnum = z.enum([
  'VALIDATE',
  'RESOLVE_CONTRADICTION',
  'DISCOVER',
  'NO_FURTHER_RESEARCH',
]);

export const RecommendedMethodEnum = z.enum([
  'secondary_research',
  'interview',
  'survey',
  'experiment',
  'internal_data',
]);

export const InformationGapSchema = z.object({
  gapId: z.string().min(1),
  question: z.string().min(1),
  whyItMatters: z.string().default(''),
  relatedHypothesisIds: z.array(z.string()).default([]),
  existingEvidenceIds: z.array(z.string()).default([]),
  gapCategory: GapCategoryEnum.default('DISCOVER'),
  gapType: z
    .enum(['behavioural', 'quantitative', 'motivational', 'economic', 'competitive', 'decision_related'])
    .catch('behavioural'),
  recommendedMethod: RecommendedMethodEnum.catch('interview'),
  scores: GapScoresSchema,
  priority: z.number().min(1).max(10),
  reasoning: z.string().optional().default(''),
});

export const LearningObjectiveSchema = z.object({
  objectiveId: z.string().min(1),
  description: z.string().min(1),
  priority: z.number().min(1).max(10),
  relatedGapIds: z.array(z.string()).default([]),
  relatedHypothesisIds: z.array(z.string()).default([]),
  recommendedMethod: RecommendedMethodEnum.catch('interview'),
});

export const EvidenceAssessmentSummarySchema = z.object({
  establishedCount: z.number().int().nonnegative().default(0),
  provisionalCount: z.number().int().nonnegative().default(0),
  conflictingCount: z.number().int().nonnegative().default(0),
  unknownCount: z.number().int().nonnegative().default(0),
  syntheticBlockedCount: z.number().int().nonnegative().default(0),
  auditStatus: z.string().default('NOT_RUN'),
  financialValidationStatus: z.string().default('not_run'),
});

export const ResearchBlueprintSchema = z.object({
  planId: z.string().min(1),
  projectId: z.string().min(1),
  version: z.number().int().positive().default(1),
  sourceDossierId: z.string().default('manual'),
  brief: ResearchBriefSchema,
  evidenceInventory: z.array(EvidenceItemSchema).default([]),
  evidenceAssessment: EvidenceAssessmentSummarySchema.optional(),
  hypotheses: z.array(HypothesisSchema).default([]),
  informationGaps: z.array(InformationGapSchema).default([]),
  learningObjectives: z.array(LearningObjectiveSchema).default([]),
  recommendedMethods: z.array(z.string()).default([]),
  alreadyKnownSummary: z.array(z.string()).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});

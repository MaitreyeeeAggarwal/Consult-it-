import { z } from 'zod';

export const RecruitmentStatusEnum = z.enum([
  'recruited',
  'screened',
  'approved',
  'scheduled',
  'interviewed',
  'rejected',
]);

export const ConsentStatusEnum = z.enum(['pending', 'granted', 'declined', 'revoked']);

export const SegmentQuotaSchema = z.object({
  segment: z.string().min(1),
  targetCount: z.number().int().positive().max(200),
  description: z.string().optional().default(''),
});

export const ScreeningQuestionSchema = z.object({
  questionId: z.string().min(1),
  prompt: z.string().min(1),
  type: z.enum(['yes_no', 'text', 'single_choice']).default('yes_no'),
  options: z.array(z.string()).optional().default([]),
  required: z.boolean().default(true),
  expectedAnswer: z.string().optional(), // e.g. 'yes' for eligibility gate
  disqualifiesOnMismatch: z.boolean().default(false),
});

export const RecruitmentBriefSchema = z.object({
  briefId: z.string().min(1),
  campaignId: z.string().min(1),
  projectId: z.string().nullable().optional(),
  researchObjective: z.string().min(1),
  segmentQuotas: z.array(SegmentQuotaSchema).min(1),
  screeningQuestions: z.array(ScreeningQuestionSchema).default([]),
  recruitmentChannels: z.array(z.string()).default([]),
  privacyNotice: z.string().min(1),
  shareToken: z.string().min(12),
  isActive: z.boolean().default(true),
  isPlanningAssumption: z.boolean().default(true),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const PublicOptInSubmissionSchema = z.object({
  displayName: z.string().min(2, 'Full name is required.'),
  email: z.string().email('Valid email address is required.').optional().or(z.literal('')),
  phoneE164: z
    .string()
    .regex(/^\+[1-9]\d{6,14}$/, 'Phone number must be valid E.164 format (e.g. +61412345678).'),
  roleTitle: z.string().min(1, 'Current role is required.'),
  company: z.string().optional().default(''),
  geography: z.string().min(1, 'Location/geography is required.'),
  segment: z.string().min(1, 'Please select the segment that best describes you.'),
  screeningAnswers: z.record(z.string(), z.string()).default({}),
  availability: z.string().min(2, 'Please provide your preferred call time or availability.'),
  scheduledAt: z.string().optional().nullable(),
  // Separate, explicit consent flags
  contactConsentGranted: z.boolean().refine((v) => v === true, {
    message: 'Contact permission is required so we can reach you about this interview.',
  }),
  researchConsentPreference: z.enum(['granted', 'declined']).default('granted'),
  // Declining audio recording MUST NOT be interpreted as declining research participation.
  recordingConsentPreference: z.enum(['granted', 'declined']).default('declined'),
  transcriptionAcknowledged: z.boolean().refine((v) => v === true, {
    message: 'Please acknowledge that live speech transcription is used during the voice call.',
  }),
});

export const ParticipantUpdateSchema = z.object({
  recruitmentStatus: RecruitmentStatusEnum.optional(),
  eligibilityStatus: z.enum(['pending', 'eligible', 'ineligible', 'suppressed']).optional(),
  contactConsentStatus: ConsentStatusEnum.optional(),
  researchConsentStatus: ConsentStatusEnum.optional(),
  recordingConsentStatus: ConsentStatusEnum.optional(),
  availability: z.string().optional(),
  scheduledAt: z.string().nullable().optional(),
  screeningNotes: z.string().optional(),
  notes: z.string().optional(),
  optedOut: z.boolean().optional(),
});

export const ManualParticipantSchema = z.object({
  displayName: z.string().min(1, 'Participant name is required.'),
  email: z.string().email().optional().or(z.literal('')),
  phoneE164: z
    .string()
    .regex(/^\+[1-9]\d{6,14}$/, 'Phone number must be valid E.164 format (e.g. +14155550123).')
    .optional()
    .or(z.literal('')),
  roleTitle: z.string().optional().default(''),
  company: z.string().optional().default(''),
  geography: z.string().optional().default(''),
  segment: z.string().optional().default(''),
  recruitmentSource: z.string().optional().default('manual_pilot'),
  availability: z.string().optional().default(''),
  notes: z.string().optional().default(''),
  contactConsentStatus: ConsentStatusEnum.default('pending'),
  researchConsentStatus: ConsentStatusEnum.default('pending'),
  recordingConsentStatus: ConsentStatusEnum.default('pending'),
});

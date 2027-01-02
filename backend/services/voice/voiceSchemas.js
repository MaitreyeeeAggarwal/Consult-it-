import { z } from 'zod';

export const InterviewStatusEnum = z.enum([
  'created',
  'initiating',
  'initiated',
  'ringing',
  'in-progress',
  'completed',
  'failed',
  'busy',
  'no-answer',
  'canceled',
  'opted_out',
]);

export const ConsentTypeEnum = z.enum(['contact', 'research', 'recording']);

export const ConsentProofSchema = z.object({
  granted: z.boolean().refine((v) => v === true, 'Consent must be explicitly granted.'),
  consentSource: z.string().min(2, 'Consent source is required (e.g. written_opt_in, booking_form).'),
  purpose: z.string().min(4, 'Consent purpose is required.'),
  wordingShown: z.string().min(8, 'Exact consent wording shown to the participant is required.'),
  grantedAt: z.string().optional(),
});

export const StartCallRequestSchema = z.object({
  campaignId: z.string().min(1),
  participantId: z.string().optional(),
  toPhoneNumber: z
    .string()
    .regex(/^\+[1-9]\d{6,14}$/, 'Phone number must be valid E.164 format (e.g. +14155550123).'),
  // Contact consent proof (required BEFORE placing outbound call).
  // Research consent and recording consent are obtained separately after connecting.
  contactConsent: ConsentProofSchema.optional(),
  explicitParticipantConsent: z.boolean().optional(),
  participantName: z.string().optional(),
  idempotencyKey: z.string().min(1).max(128).optional(),
}).superRefine((val, ctx) => {
  if (!val.contactConsent) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['contactConsent'],
      message:
        'Structured contactConsent proof (consentSource, purpose, wordingShown, granted: true) is required before placing an outbound call. A bare boolean is not sufficient proof.',
    });
  }
});

export const TurnLifecycleStateEnum = z.enum([
  'RECEIVED',
  'PROCESSED',
  'RESPONSE_SAVED',
  'DELIVERED',
]);

export const ConsentStateSchema = z.object({
  disclosedAi: z.boolean().default(false),
  contactConsent: z.boolean().default(false),
  researchConsent: z.boolean().default(false),
  recordingConsent: z.boolean().default(false),
  optedOut: z.boolean().default(false),
  consentTimestamp: z.string().nullable().default(null),
  optOutAt: z.string().nullable().default(null),
});

export const VoiceTurnSchema = z.object({
  interviewId: z.string().min(1),
  turnIndex: z.number().int().nonnegative(),
  sourceEventId: z.string().min(1).optional(),
  role: z.enum(['agent', 'participant', 'system']),
  text: z.string().min(1),
  deliveryState: TurnLifecycleStateEnum.default('RECEIVED'),
  linkedObjectiveIds: z.array(z.string()).default([]),
  createdAt: z.string().optional(),
});

export const CallStatusCallbackSchema = z.object({
  CallSid: z.string().min(1),
  CallStatus: z.string().min(1),
  SequenceNumber: z.coerce.number().int().nonnegative().default(0),
  CallDuration: z.coerce.number().int().nonnegative().optional(),
  Timestamp: z.string().optional(),
});

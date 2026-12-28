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

export const StartCallRequestSchema = z.object({
  campaignId: z.string().min(1),
  participantId: z.string().optional(),
  toPhoneNumber: z
    .string()
    .regex(/^\+[1-9]\d{6,14}$/, 'Phone number must be valid E.164 format (e.g. +14155550123).'),
  explicitParticipantConsent: z
    .boolean()
    .refine((v) => v === true, 'Explicit participant consent is required before placing an outbound call.'),
  participantName: z.string().optional(),
});

export const ConsentStateSchema = z.object({
  disclosedAi: z.boolean().default(false),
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

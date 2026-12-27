import { z } from 'zod';

export const CampaignChecklistSchema = z.object({
  recruitmentMethod: z.enum(['manual_pilot', 'email_outreach', 'panel']).default('manual_pilot'),
  eligibilityConfirmed: z.boolean().default(false),
  consentAndAiDisclosureReady: z.boolean().default(true),
  recordingPermissionConfigured: z.boolean().default(true),
  callingScheduleDefined: z.boolean().default(false),
});

export const CampaignSchema = z.object({
  campaignId: z.string().min(1),
  projectId: z.string().min(1),
  researchPlanId: z.string().min(1),
  interviewPlanId: z.string().min(1),
  interviewPlanVersion: z.number().int().positive(),
  name: z.string().min(1),
  targetSegment: z.string().min(1),
  targetSampleSize: z.number().int().positive().max(200).default(5),
  durationMinutes: z.number().int().positive().max(60).default(15),
  interviewMethod: z
    .enum(['ai_phone_interview', 'human_led_interview', 'video_interview'])
    .default('ai_phone_interview'),
  callingSchedule: z.string().optional().default(''),
  status: z.enum(['draft', 'ready_for_pilot']).default('draft'),
  isIllustrativeOrPilot: z.boolean().default(true),
  checklist: CampaignChecklistSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});

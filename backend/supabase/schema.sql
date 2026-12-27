-- ConsultIt Supabase Schema
-- Run this in Supabase Dashboard -> SQL Editor for your active project.

-- 1. Core Secondary Research Reports (required for existing report saving/fetching)
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  user_id text,
  company text not null,
  report_type text,
  content jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_reports_user_created
  on public.reports (user_id, created_at desc);

-- 2. Phase 1: Research Projects & Planner Blueprints
create table if not exists public.research_projects (
  id text primary key,
  objective text not null,
  decision_to_inform text,
  target_audience jsonb not null default '[]'::jsonb,
  geography text,
  research_mode text not null default 'mixed',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.research_plan_versions (
  plan_id text primary key,
  project_id text references public.research_projects(id) on delete cascade,
  version integer not null default 1,
  source_dossier_id text,
  blueprint jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Phase 2: Interview Plans (versioned & frozen when approved)
create table if not exists public.interview_plans (
  plan_id text primary key,
  research_plan_id text references public.research_plan_versions(plan_id) on delete cascade,
  project_id text references public.research_projects(id) on delete cascade,
  version integer not null default 1,
  status text not null check (status in ('draft', 'approved', 'archived')),
  research_mode text not null check (research_mode in ('exploratory', 'validation', 'mixed')),
  duration_minutes integer not null default 15,
  plan_payload jsonb not null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. Phase 3/4: Pilot Campaigns & Voice Interviews
create table if not exists public.campaigns (
  campaign_id text primary key,
  project_id text references public.research_projects(id) on delete cascade,
  research_plan_id text references public.research_plan_versions(plan_id) on delete set null,
  interview_plan_id text references public.interview_plans(plan_id) on delete restrict,
  interview_plan_version integer not null,
  name text not null,
  target_segment text not null,
  target_sample_size integer not null default 5,
  duration_minutes integer not null default 15,
  interview_method text not null default 'ai_phone_interview',
  calling_schedule text default '',
  status text not null default 'draft' check (status in ('draft', 'ready_for_pilot', 'active', 'completed', 'paused')),
  checklist jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.campaign_participants (
  participant_id text primary key,
  campaign_id text not null references public.campaigns(campaign_id) on delete cascade,
  display_name text,
  phone_e164 text,
  segment text,
  eligibility_status text not null default 'pending',
  opted_out boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.interview_consent (
  consent_id uuid primary key default gen_random_uuid(),
  participant_id text references public.campaign_participants(participant_id) on delete set null,
  interview_id text not null,
  disclosed_ai boolean not null default false,
  recording_consent boolean not null default false,
  opted_out boolean not null default false,
  consent_timestamp timestamptz,
  opt_out_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.interviews (
  interview_id text primary key,
  campaign_id text references public.campaigns(campaign_id) on delete set null,
  participant_id text references public.campaign_participants(participant_id) on delete set null,
  interview_plan_id text references public.interview_plans(plan_id) on delete restrict,
  interview_plan_version integer not null,
  call_sid text unique,
  status text not null default 'created',
  completion_reason text,
  started_at timestamptz,
  ended_at timestamptz,
  duration_seconds integer,
  state_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.interview_turns (
  turn_id uuid primary key default gen_random_uuid(),
  interview_id text not null references public.interviews(interview_id) on delete cascade,
  turn_index integer not null,
  source_event_id text,
  role text not null check (role in ('agent', 'participant', 'system')),
  text text not null,
  linked_objective_ids jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (interview_id, turn_index)
);

create unique index if not exists idx_interview_turns_event_dedupe
  on public.interview_turns (interview_id, source_event_id)
  where source_event_id is not null;

create table if not exists public.interview_evidence (
  evidence_id uuid primary key default gen_random_uuid(),
  interview_id text not null references public.interviews(interview_id) on delete cascade,
  turn_id uuid references public.interview_turns(turn_id) on delete set null,
  claim text not null,
  supporting_quote text not null,
  evidence_type text not null,
  source_type text not null default 'real_primary',
  confidence text not null default 'medium',
  created_at timestamptz not null default now()
);

create table if not exists public.call_events (
  event_id uuid primary key default gen_random_uuid(),
  call_sid text not null,
  event_type text not null,
  sequence_number integer not null default 0,
  payload jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now(),
  unique (call_sid, event_type, sequence_number)
);

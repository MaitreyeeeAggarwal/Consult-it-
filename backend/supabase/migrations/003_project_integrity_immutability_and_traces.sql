-- Migration 003: Project-centric FKs, DB-level approved plan immutability,
-- NULL-safe webhook idempotency, retention/privacy workflows, and LLM execution traces.
-- Run in Supabase Dashboard -> SQL Editor AFTER schema.sql and 002_auth_and_research_jobs.sql.

-- =========================================================================
-- A. CONNECT EVERYTHING TO research_projects (CENTRAL UNIT OF WORK)
-- =========================================================================
alter table if exists public.reports
  add column if not exists project_id text references public.research_projects(id) on delete set null;

alter table if exists public.research_jobs
  add column if not exists project_id text references public.research_projects(id) on delete set null;

alter table if exists public.interviews
  add column if not exists project_id text references public.research_projects(id) on delete set null;

create index if not exists idx_reports_project
  on public.reports (project_id, created_at desc);

create index if not exists idx_research_jobs_project
  on public.research_jobs (project_id, created_at desc);

create index if not exists idx_interviews_project
  on public.interviews (project_id, created_at desc);

-- =========================================================================
-- B. ENFORCE IMMUTABLE APPROVED INTERVIEW PLANS AT THE DATABASE LEVEL
-- =========================================================================
-- Once an interview_plan row has status = 'approved', its content, version,
-- duration, and research_mode can NEVER be edited in place or deleted.
-- Only archiving (status: 'approved' -> 'archived') is permitted.
create or replace function public.prevent_approved_interview_plan_mutation()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' and old.status = 'approved' then
    raise exception 'Approved interview plan % (v%) is immutable and cannot be deleted. Archive it instead.',
      old.plan_id, old.version;
  end if;

  if tg_op = 'UPDATE' and old.status = 'approved' then
    -- Allow archiving without modifying any frozen plan content
    if new.status = 'archived'
       and new.plan_payload is not distinct from old.plan_payload
       and new.version = old.version
       and new.duration_minutes = old.duration_minutes
       and new.research_mode = old.research_mode then
      return new;
    end if;

    raise exception 'Approved interview plan % (v%) is immutable. Fork a new draft version instead of modifying it.',
      old.plan_id, old.version;
  end if;

  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_immutable_approved_interview_plan on public.interview_plans;
create trigger trg_immutable_approved_interview_plan
  before update or delete on public.interview_plans
  for each row
  execute function public.prevent_approved_interview_plan_mutation();

-- =========================================================================
-- C. EXPLICIT FROZEN PLAN SNAPSHOT ON INTERVIEWS
-- =========================================================================
alter table if exists public.interviews
  add column if not exists approved_plan_snapshot jsonb;

-- Backfill composite unique key on interview_plans so (plan_id, version) can be referenced unambiguously
create unique index if not exists idx_interview_plans_id_version
  on public.interview_plans (plan_id, version);

-- =========================================================================
-- D. NULL-SAFE WEBHOOK IDEMPOTENCY ON call_events
-- =========================================================================
-- Standard Postgres UNIQUE(call_sid, event_type, sequence_number) allows multiple rows
-- when sequence_number IS NULL. A NOT NULL dedupe_key prevents all duplicates.
alter table if exists public.call_events
  add column if not exists provider_event_id text;

alter table if exists public.call_events
  add column if not exists dedupe_key text;

update public.call_events
set dedupe_key = coalesce(provider_event_id, call_sid || ':' || event_type || ':' || coalesce(sequence_number::text, 'none'))
where dedupe_key is null;

alter table if exists public.call_events
  alter column dedupe_key set not null;

create unique index if not exists idx_call_events_dedupe_key
  on public.call_events (dedupe_key);

-- =========================================================================
-- E. RETENTION, DELETION & PRIVACY WORKFLOWS
-- =========================================================================
alter table if exists public.campaign_participants
  add column if not exists retention_expires_at timestamptz default (now() + interval '180 days'),
  add column if not exists deleted_at timestamptz;

alter table if exists public.interviews
  add column if not exists retention_expires_at timestamptz default (now() + interval '180 days'),
  add column if not exists deleted_at timestamptz;

alter table if exists public.interview_turns
  add column if not exists retention_expires_at timestamptz default (now() + interval '180 days');

-- Audit trail for data export & deletion requests (GDPR / privacy compliance)
create table if not exists public.privacy_requests (
  request_id uuid primary key default gen_random_uuid(),
  user_id text not null,
  participant_id text references public.campaign_participants(participant_id) on delete set null,
  request_type text not null check (request_type in ('export', 'delete')),
  status text not null default 'pending' check (status in ('pending', 'completed', 'rejected')),
  notes text,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

-- Controlled PII erasure function: removes phone/name while retaining anonymized consent audit log
create or replace function public.redact_participant_pii(p_participant_id text)
returns void
language plpgsql
security definer
as $$
begin
  update public.campaign_participants
  set display_name = null,
      phone_e164 = null,
      opted_out = true,
      deleted_at = now()
  where participant_id = p_participant_id;
end;
$$;

-- =========================================================================
-- F. LLM EXECUTION TRACES (OBSERVABILITY & COST TRACKING)
-- =========================================================================
create table if not exists public.llm_traces (
  trace_id uuid primary key default gen_random_uuid(),
  job_id text references public.research_jobs(job_id) on delete set null,
  user_id text,
  stage text,
  provider text not null,
  model text not null,
  input_version text,
  validation_status text not null default 'not_applicable'
    check (validation_status in ('passed', 'failed', 'salvaged', 'not_applicable')),
  duration_ms integer not null default 0,
  prompt_tokens integer,
  completion_tokens integer,
  total_tokens integer,
  estimated_cost_usd numeric(10, 6),
  fallback_count integer not null default 0,
  error_kind text,
  error_message text,
  created_at timestamptz not null default now()
);

create index if not exists idx_llm_traces_job
  on public.llm_traces (job_id, created_at asc);

alter table if exists public.privacy_requests enable row level security;
alter table if exists public.llm_traces enable row level security;

-- Migration 002: Ownership columns for cross-user isolation + durable async research_jobs
-- Run this in Supabase Dashboard -> SQL Editor.
--
-- SECURITY NOTE:
-- RLS can be enabled on these tables as defense-in-depth for direct anon/authenticated
-- client queries. However, the Express backend uses SUPABASE_SERVICE_ROLE_KEY, which
-- BYPASSES Postgres RLS. All backend endpoints therefore verify the caller's Supabase
-- Auth JWT via authMiddleware.js and enforce user_id = req.user.id in every query.

alter table if exists public.research_projects
  add column if not exists owner_user_id text;

alter table if exists public.research_plan_versions
  add column if not exists owner_user_id text;

alter table if exists public.interview_plans
  add column if not exists owner_user_id text;

alter table if exists public.campaigns
  add column if not exists owner_user_id text;

alter table if exists public.interviews
  add column if not exists owner_user_id text;

do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'research_projects') then
    execute 'create index if not exists idx_research_projects_owner on public.research_projects (owner_user_id, created_at desc)';
  end if;
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'campaigns') then
    execute 'create index if not exists idx_campaigns_owner on public.campaigns (owner_user_id, created_at desc)';
  end if;
end $$;

-- Durable asynchronous Research Jobs table
create table if not exists public.research_jobs (
  job_id text primary key,
  user_id text not null,
  status text not null default 'QUEUED'
    check (status in ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED')),
  stage text not null default 'Queued',
  progress integer not null default 0 check (progress >= 0 and progress <= 100),
  input_payload jsonb not null default '{}'::jsonb,
  events jsonb not null default '[]'::jsonb,
  report_id uuid references public.reports(id) on delete set null,
  error_code text,
  error_message text,
  retry_count integer not null default 0,
  max_retries integer not null default 1,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_research_jobs_user_created
  on public.research_jobs (user_id, created_at desc);

create index if not exists idx_research_jobs_status
  on public.research_jobs (status, created_at asc);

-- Defense-in-depth RLS (does NOT restrict service_role; protects direct client access)
alter table if exists public.reports enable row level security;
alter table if exists public.research_projects enable row level security;
alter table if exists public.research_plan_versions enable row level security;
alter table if exists public.interview_plans enable row level security;
alter table if exists public.campaigns enable row level security;
alter table if exists public.campaign_participants enable row level security;
alter table if exists public.interview_consent enable row level security;
alter table if exists public.interviews enable row level security;
alter table if exists public.interview_turns enable row level security;
alter table if exists public.interview_evidence enable row level security;
alter table if exists public.call_events enable row level security;
alter table if exists public.research_jobs enable row level security;

-- Migration 005: Atomic job leases/heartbeats, idempotent report linking,
-- and durable transcript outbox for crash-safe primary evidence recovery.
-- Status: Written (not yet applied to production).

-- 1. Atomic lease & heartbeat columns on research_jobs
alter table if exists public.research_jobs
  add column if not exists worker_id text,
  add column if not exists lease_expires_at timestamptz,
  add column if not exists heartbeat_at timestamptz,
  add column if not exists idempotency_key text;

create unique index if not exists idx_research_jobs_idempotency
  on public.research_jobs (user_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists idx_research_jobs_lease_expiry
  on public.research_jobs (status, lease_expires_at)
  where status in ('QUEUED', 'RUNNING');

-- 2. Durable transcript outbox (prevents silent loss of failed transcript writes on restart)
create table if not exists public.transcript_outbox (
  outbox_id uuid primary key default gen_random_uuid(),
  interview_id text not null references public.interviews(interview_id) on delete cascade,
  source_event_id text not null,
  turn_index integer not null,
  role text not null check (role in ('agent', 'participant', 'system')),
  text text not null,
  linked_objective_ids jsonb not null default '[]'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'flushed', 'failed')),
  attempt_count integer not null default 0,
  last_error text,
  next_retry_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (interview_id, source_event_id)
);

create index if not exists idx_transcript_outbox_pending
  on public.transcript_outbox (status, next_retry_at)
  where status = 'pending';

-- 3. Expand evidence_edges & hypothesis_versions scope to 4 distinct levels
alter table if exists public.evidence_edges
  drop constraint if exists evidence_edges_scope_check;
alter table if exists public.evidence_edges
  add constraint evidence_edges_scope_check
  check (scope in ('individual', 'recurring', 'segment', 'population', 'participant'));

alter table if exists public.hypothesis_versions
  drop constraint if exists hypothesis_versions_evidence_scope_check;
alter table if exists public.hypothesis_versions
  add constraint hypothesis_versions_evidence_scope_check
  check (evidence_scope in ('individual', 'recurring', 'segment', 'population', 'participant'));

alter table if exists public.hypothesis_versions
  add column if not exists sample_size integer,
  add column if not exists segment_coverage text,
  add column if not exists recruitment_method text,
  add column if not exists sampling_limitations text;

-- Defense-in-depth RLS (backend service_role bypasses RLS; enforce ownership in backend repos)
alter table if exists public.transcript_outbox enable row level security;

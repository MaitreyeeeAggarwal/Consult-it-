-- Migration 004: 3-tier consent records, transactional voice turn lifecycle,
-- and unified relational Evidence Graph + versioned Hypothesis History.
-- Run in Supabase Dashboard -> SQL Editor AFTER schema.sql, 002, and 003.

-- =========================================================================
-- 3A. THREE SEPARATE CONSENT TYPES (contact | research | recording)
-- =========================================================================
create table if not exists public.consent_records (
  consent_id uuid primary key default gen_random_uuid(),
  project_id text references public.research_projects(id) on delete set null,
  participant_id text references public.campaign_participants(participant_id) on delete set null,
  interview_id text references public.interviews(interview_id) on delete set null,
  consent_type text not null check (consent_type in ('contact', 'research', 'recording')),
  granted boolean not null,
  consent_source text not null, -- e.g. 'written_opt_in', 'booking_form', 'verbal_call_disclosure'
  purpose text not null,
  wording_shown text not null,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  recorded_by text,
  created_at timestamptz not null default now()
);

create index if not exists idx_consent_records_participant
  on public.consent_records (participant_id, consent_type, granted_at desc);

create index if not exists idx_consent_records_interview
  on public.consent_records (interview_id, consent_type, granted_at desc);

-- =========================================================================
-- 3B. EXPLICIT TRANSACTIONAL TURN LIFECYCLE ON interview_turns
-- =========================================================================
-- Lifecycle: RECEIVED -> PROCESSED -> RESPONSE_SAVED -> DELIVERED
alter table if exists public.interview_turns
  add column if not exists delivery_state text not null default 'RECEIVED'
    check (delivery_state in ('RECEIVED', 'PROCESSED', 'RESPONSE_SAVED', 'DELIVERED')),
  add column if not exists delivered_at timestamptz,
  add column if not exists response_turn_id uuid references public.interview_turns(turn_id) on delete set null;

create index if not exists idx_interview_turns_undelivered
  on public.interview_turns (interview_id, delivery_state)
  where role = 'agent' and delivery_state = 'RESPONSE_SAVED';

-- =========================================================================
-- 3C. SINGLE-USE WEBSOCKET TOKEN REPLAY LOG (optional distributed store)
-- =========================================================================
create table if not exists public.voice_ws_token_uses (
  jti text primary key,
  interview_id text not null,
  call_sid text,
  expires_at timestamptz not null,
  used_at timestamptz not null default now()
);

-- =========================================================================
-- 4. UNIFIED RELATIONAL EVIDENCE GRAPH & HYPOTHESIS VERSION HISTORY
-- =========================================================================
create table if not exists public.evidence_nodes (
  evidence_id text primary key,
  project_id text references public.research_projects(id) on delete cascade,
  source_type text not null check (source_type in ('secondary', 'real_primary', 'synthetic', 'calculated')),
  source_id text not null,
  passage_id text,
  exact_passage text,
  verification_status text not null check (verification_status in ('verified', 'partial', 'unverified')),
  participant_id text references public.campaign_participants(participant_id) on delete set null,
  observed_at timestamptz not null default now(),
  source_date timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_evidence_nodes_project_type
  on public.evidence_nodes (project_id, source_type);

create table if not exists public.evidence_edges (
  edge_id uuid primary key default gen_random_uuid(),
  project_id text references public.research_projects(id) on delete cascade,
  evidence_id text not null references public.evidence_nodes(evidence_id) on delete cascade,
  claim_id text,
  hypothesis_id text,
  relationship text not null check (relationship in ('supports', 'contradicts', 'derived_from', 'validates')),
  scope text not null default 'participant' check (scope in ('participant', 'population')),
  note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_evidence_edges_hypothesis
  on public.evidence_edges (hypothesis_id, relationship);

create table if not exists public.hypothesis_versions (
  version_id uuid primary key default gen_random_uuid(),
  hypothesis_id text not null,
  project_id text references public.research_projects(id) on delete cascade,
  version_number integer not null default 1,
  status text not null check (status in ('untested', 'supported', 'contradicted', 'inconclusive')),
  evidence_scope text not null default 'participant' check (evidence_scope in ('participant', 'population')),
  supporting_participant_count integer not null default 0,
  contradicting_participant_count integer not null default 0,
  rationale text not null default '',
  created_at timestamptz not null default now(),
  unique (hypothesis_id, version_number)
);

-- Defense-in-depth RLS (backend service_role bypasses RLS; enforce ownership in backend repos)
alter table if exists public.consent_records enable row level security;
alter table if exists public.voice_ws_token_uses enable row level security;
alter table if exists public.evidence_nodes enable row level security;
alter table if exists public.evidence_edges enable row level security;
alter table if exists public.hypothesis_versions enable row level security;

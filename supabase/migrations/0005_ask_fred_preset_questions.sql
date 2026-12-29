-- =============================================================================
-- ASK FRED — HISTORICAL RESEARCH ARCHIVE
-- Migration 0005: Pre-Approved Preset Questions (Zero-Cost Instant Answers)
-- =============================================================================
-- Only server-side service_role credentials may write to this table.
-- Public readers never access draft or needs_refresh rows directly.
-- =============================================================================

create table if not exists public.preset_questions (
  id uuid primary key default gen_random_uuid(),
  question text not null,
  normalized_question text not null,
  answer text not null default '',
  citations jsonb not null default '[]'::jsonb,
  cited_document_ids uuid[] not null default '{}',
  suggested_follow_ups jsonb not null default '[]'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'approved', 'needs_refresh')),
  is_enabled boolean not null default true,
  display_order integer not null default 0,
  approved_at timestamptz,
  approved_by text,
  last_updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_preset_questions_normalized
  on public.preset_questions (normalized_question);

create index if not exists idx_preset_questions_order
  on public.preset_questions (display_order asc, created_at asc);

drop trigger if exists trg_preset_questions_updated_at on public.preset_questions;
create trigger trg_preset_questions_updated_at
  before update on public.preset_questions
  for each row execute function public.ask_fred_set_updated_at();

alter table public.preset_questions enable row level security;

-- Zero anon/authenticated policies: only server-side service_role routes may read/write.
-- Public readers receive strictly approved, enabled presets with published citations via /api/ask-fred/presets.

-- Seed the six default Example Research Questions as drafts (hidden from readers until approved)
insert into public.preset_questions (question, normalized_question, status, is_enabled, display_order)
values
  ('Who was Fred G. Pastore?', 'who was fred g pastore', 'draft', true, 1),
  ('What do the records say about East Boston?', 'what do the records say about east boston', 'draft', true, 2),
  ('What happened on October 30, 1959?', 'what happened on october 30 1959', 'draft', true, 3),
  ('Which documents mention Maverick Square?', 'which documents mention maverick square', 'draft', true, 4),
  ('What connections exist between people in the archive?', 'what connections exist between people in the archive', 'draft', true, 5),
  ('Which accounts contradict one another?', 'which accounts contradict one another', 'draft', true, 6)
on conflict (normalized_question) do nothing;

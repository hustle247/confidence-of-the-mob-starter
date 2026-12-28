-- =============================================================================
-- ASK FRED — HISTORICAL RESEARCH ARCHIVE
-- Migration 0003: Reader Accounts, Profile Reasons & User-Linked Conversations
-- =============================================================================
-- Builds on 0001_ask_fred_phase1_archive.sql and 0002_ask_fred_phase2_retrieval.sql
-- =============================================================================

-- 1. Enrich access_entitlements with reader profile fields (name + reason)
alter table public.access_entitlements
  add column if not exists full_name text,
  add column if not exists interest_reason text,
  add column if not exists interest_note text,
  add column if not exists monthly_question_limit integer;

-- Ensure one entitlement row per lowercase email for clean upserts
create unique index if not exists uq_access_entitlements_email_lower
  on public.access_entitlements (lower(email))
  where email is not null;

-- 2. Store user_email & user_name directly on conversations for fast admin lookup
alter table public.conversations
  add column if not exists user_email text,
  add column if not exists user_name text,
  add column if not exists interest_reason text;

create index if not exists idx_conversations_user_email
  on public.conversations (lower(user_email), created_at desc);

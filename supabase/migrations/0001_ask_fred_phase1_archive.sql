-- =============================================================================
-- ASK FRED — HISTORICAL RESEARCH ARCHIVE
-- Migration 0001: Phase 1 Core Schema, Full-Text & Trigram Search, and RLS
-- =============================================================================
-- Safe to run on Supabase PostgreSQL 15+
-- Private by default: all unapproved / private records are inaccessible to anon
-- and standard authenticated roles via Row-Level Security (RLS).
-- =============================================================================

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;
create extension if not exists unaccent;

-- -----------------------------------------------------------------------------
-- Utility: automatic updated_at trigger
-- -----------------------------------------------------------------------------
create or replace function public.ask_fred_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 1. document_collections
-- -----------------------------------------------------------------------------
create table if not exists public.document_collections (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text default '',
  is_public boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_document_collections_updated_at on public.document_collections;
create trigger trg_document_collections_updated_at
  before update on public.document_collections
  for each row execute function public.ask_fred_set_updated_at();

-- -----------------------------------------------------------------------------
-- 2. documents
-- -----------------------------------------------------------------------------
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  original_filename text not null,
  display_title text not null,
  description text default '',
  document_type text not null default 'other' check (
    document_type in (
      'investigative_report',
      'government_record',
      'personal_letter',
      'newspaper_clipping',
      'handwritten_note',
      'photograph',
      'court_document',
      'book_excerpt',
      'podcast_transcript',
      'external_research',
      'other'
    )
  ),
  source_classification text not null default 'original_archive_document' check (
    source_classification in (
      'original_archive_document',
      'firsthand_account',
      'government_record',
      'court_record',
      'contemporary_newspaper',
      'personal_correspondence',
      'book_narrative',
      'podcast_transcript',
      'interview',
      'external_historical_research',
      'editorial_commentary'
    )
  ),
  collection_id uuid references public.document_collections(id) on delete set null,

  -- Historical dates with flexible precision
  document_date_raw text,
  document_date_start date,
  document_date_end date,
  date_precision text not null default 'unknown' check (
    date_precision in ('exact', 'month', 'year', 'decade', 'range', 'estimated', 'unknown')
  ),

  -- Physical & storage metadata
  page_count integer not null default 0 check (page_count >= 0),
  mime_type text not null,
  file_extension text not null,
  file_size_bytes bigint not null default 0 check (file_size_bytes >= 0),
  storage_bucket text not null,
  storage_prefix text not null,
  original_storage_path text not null,
  public_storage_prefix text,
  sha256_checksum text not null,

  -- Duplicate detection
  is_duplicate boolean not null default false,
  duplicate_of_document_id uuid references public.documents(id) on delete set null,

  -- Pipeline & workflow statuses (all uploads default to private / pending)
  ocr_status text not null default 'pending' check (
    ocr_status in ('pending', 'processing', 'completed', 'native_extracted', 'failed', 'skipped_duplicate')
  ),
  ocr_confidence_avg numeric(5,4),
  ocr_quality_metrics jsonb not null default '{}'::jsonb,

  review_status text not null default 'pending_review' check (
    review_status in ('pending_review', 'needs_attention', 'in_review', 'approved', 'rejected')
  ),
  publication_status text not null default 'private' check (
    publication_status in ('private', 'published', 'unpublished')
  ),
  indexing_status text not null default 'not_indexed' check (
    indexing_status in ('not_indexed', 'pending_index', 'indexing', 'indexed', 'failed', 'pending_removal', 'removed')
  ),
  access_level text not null default 'private' check (
    access_level in ('private', 'public', 'free_user', 'book_purchaser', 'premium_researcher', 'institutional', 'admin')
  ),

  -- Provider-agnostic index tracking (disposable / rebuildable)
  provider_index_ids jsonb not null default '{}'::jsonb,

  -- Structured metadata: facts vs AI inferences vs human-approved
  extracted_metadata jsonb not null default '{}'::jsonb,
  inferred_metadata jsonb not null default '{}'::jsonb,
  approved_metadata jsonb not null default '{}'::jsonb,
  sensitivity_flags jsonb not null default '[]'::jsonb,
  redaction_applied boolean not null default false,

  -- Safety & versioning
  is_synthetic boolean not null default false,
  version_number integer not null default 1 check (version_number >= 1),
  estimated_processing_cost_usd numeric(10,6) not null default 0,
  uploaded_by text,
  reviewed_by text,
  reviewed_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_documents_sha256 on public.documents (sha256_checksum);
create index if not exists idx_documents_statuses on public.documents (publication_status, review_status, ocr_status, indexing_status);
create index if not exists idx_documents_collection on public.documents (collection_id);
create index if not exists idx_documents_date_start on public.documents (document_date_start);
create index if not exists idx_documents_type_source on public.documents (document_type, source_classification);
create index if not exists idx_documents_title_trgm on public.documents using gin (display_title gin_trgm_ops);

drop trigger if exists trg_documents_updated_at on public.documents;
create trigger trg_documents_updated_at
  before update on public.documents
  for each row execute function public.ask_fred_set_updated_at();

-- -----------------------------------------------------------------------------
-- 3. document_pages (each page has a permanent UUID and independent search index)
-- -----------------------------------------------------------------------------
create table if not exists public.document_pages (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  page_number integer not null check (page_number >= 1),
  storage_image_path text,
  public_image_path text,
  width integer,
  height integer,
  rotation_degrees integer not null default 0,

  -- Separate raw OCR, secondary Gemini Vision review, and human-approved text
  raw_ocr_text text not null default '',
  raw_ocr_json_path text,
  ocr_confidence numeric(5,4),
  image_quality_score numeric(5,4),
  word_boxes jsonb not null default '[]'::jsonb,

  vision_review_required boolean not null default false,
  vision_transcription_text text,
  vision_discrepancies jsonb not null default '[]'::jsonb,

  approved_transcription text not null default '',
  redactions jsonb not null default '[]'::jsonb,
  is_published boolean not null default false,

  -- Mode B Search the Box: PostgreSQL Full-Text Search on APPROVED text only
  search_vector tsvector generated always as (
    to_tsvector('english', coalesce(approved_transcription, ''))
  ) stored,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (document_id, page_number)
);

create index if not exists idx_document_pages_doc on public.document_pages (document_id, page_number);
create index if not exists idx_document_pages_fts on public.document_pages using gin (search_vector);
create index if not exists idx_document_pages_trgm on public.document_pages using gin (approved_transcription gin_trgm_ops);

drop trigger if exists trg_document_pages_updated_at on public.document_pages;
create trigger trg_document_pages_updated_at
  before update on public.document_pages
  for each row execute function public.ask_fred_set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. document_versions (immutable snapshots on edit / redaction / approval)
-- -----------------------------------------------------------------------------
create table if not exists public.document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  version_number integer not null,
  change_summary text not null default '',
  approved_metadata_snapshot jsonb not null default '{}'::jsonb,
  pages_snapshot jsonb not null default '[]'::jsonb,
  redactions_snapshot jsonb not null default '[]'::jsonb,
  created_by text,
  created_at timestamptz not null default now(),
  unique (document_id, version_number)
);

-- -----------------------------------------------------------------------------
-- 5. processing_jobs & processing_events (durable queue with retries & backoff)
-- -----------------------------------------------------------------------------
create table if not exists public.processing_jobs (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  idempotency_key text not null unique,
  job_type text not null check (
    job_type in ('full_ingest', 'ocr_only', 'vision_review', 'metadata_enrichment', 'publish_derivatives', 'index_sync', 'index_remove')
  ),
  status text not null default 'queued' check (
    status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')
  ),
  current_stage text not null default 'queued',
  attempt_count integer not null default 0,
  max_attempts integer not null default 3,
  next_retry_at timestamptz,
  last_error text,
  worker_id text,
  cost_estimate_usd numeric(10,6) not null default 0,
  payload jsonb not null default '{}'::jsonb,
  result jsonb not null default '{}'::jsonb,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_processing_jobs_status on public.processing_jobs (status, next_retry_at);
create index if not exists idx_processing_jobs_doc on public.processing_jobs (document_id, created_at desc);

drop trigger if exists trg_processing_jobs_updated_at on public.processing_jobs;
create trigger trg_processing_jobs_updated_at
  before update on public.processing_jobs
  for each row execute function public.ask_fred_set_updated_at();

create table if not exists public.processing_events (
  id uuid primary key default gen_random_uuid(),
  job_id uuid references public.processing_jobs(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  stage text not null,
  level text not null default 'info' check (level in ('info', 'warn', 'error')),
  message text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_processing_events_doc on public.processing_events (document_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 6. Historical Entities & Relationships (never auto-merged)
-- -----------------------------------------------------------------------------
create table if not exists public.entities (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null check (
    entity_type in ('person', 'organization', 'location', 'address', 'event', 'case_number')
  ),
  canonical_name text not null,
  description text default '',
  is_verified boolean not null default false,
  is_public boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_entities_type_name on public.entities (entity_type, canonical_name);
create index if not exists idx_entities_name_trgm on public.entities using gin (canonical_name gin_trgm_ops);

drop trigger if exists trg_entities_updated_at on public.entities;
create trigger trg_entities_updated_at
  before update on public.entities
  for each row execute function public.ask_fred_set_updated_at();

create table if not exists public.entity_aliases (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities(id) on delete cascade,
  alias text not null,
  source_note text default '',
  created_at timestamptz not null default now(),
  unique (entity_id, alias)
);

create index if not exists idx_entity_aliases_trgm on public.entity_aliases using gin (alias gin_trgm_ops);

create table if not exists public.entity_mentions (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  page_id uuid references public.document_pages(id) on delete cascade,
  mention_text text not null,
  provenance text not null default 'extracted' check (provenance in ('extracted', 'inferred', 'human_verified')),
  confidence numeric(5,4),
  created_at timestamptz not null default now()
);

create index if not exists idx_entity_mentions_doc on public.entity_mentions (document_id);
create index if not exists idx_entity_mentions_entity on public.entity_mentions (entity_id);

create table if not exists public.document_relationships (
  id uuid primary key default gen_random_uuid(),
  source_document_id uuid not null references public.documents(id) on delete cascade,
  target_document_id uuid not null references public.documents(id) on delete cascade,
  relationship_type text not null,
  notes text default '',
  provenance text not null default 'human_verified' check (provenance in ('extracted', 'inferred', 'human_verified')),
  created_at timestamptz not null default now(),
  check (source_document_id <> target_document_id)
);

-- -----------------------------------------------------------------------------
-- 7. Provider-Agnostic Search Index Tracking (Phase 2 Ready)
-- -----------------------------------------------------------------------------
create table if not exists public.search_index_records (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  provider text not null default 'gemini_file_search',
  store_id text not null,
  provider_document_id text,
  provider_operation_name text,
  version_indexed integer not null default 1,
  status text not null default 'pending' check (
    status in ('pending', 'indexing', 'indexed', 'failed', 'removed')
  ),
  token_count_estimate integer default 0,
  cost_estimate_usd numeric(10,6) default 0,
  last_error text,
  indexed_at timestamptz,
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_search_index_records_doc on public.search_index_records (document_id, provider);

drop trigger if exists trg_search_index_records_updated_at on public.search_index_records;
create trigger trg_search_index_records_updated_at
  before update on public.search_index_records
  for each row execute function public.ask_fred_set_updated_at();

-- -----------------------------------------------------------------------------
-- 8. Future-Ready Access Entitlements (Stripe-Compatible, Phase 5)
-- -----------------------------------------------------------------------------
create table if not exists public.access_entitlements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  email text,
  access_tier text not null default 'free_user' check (
    access_tier in ('anonymous', 'free_user', 'book_purchaser', 'premium_researcher', 'institutional', 'admin')
  ),
  stripe_customer_id text,
  stripe_subscription_id text,
  stripe_checkout_session_id text,
  daily_question_limit integer,
  allow_advanced_model boolean not null default false,
  allow_document_downloads boolean not null default false,
  active boolean not null default true,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_access_entitlements_email on public.access_entitlements (lower(email));
create index if not exists idx_access_entitlements_stripe on public.access_entitlements (stripe_customer_id);

drop trigger if exists trg_access_entitlements_updated_at on public.access_entitlements;
create trigger trg_access_entitlements_updated_at
  before update on public.access_entitlements
  for each row execute function public.ask_fred_set_updated_at();

-- -----------------------------------------------------------------------------
-- 9. Immutable Audit Logs
-- -----------------------------------------------------------------------------
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_email text not null,
  action text not null,
  resource_type text not null,
  resource_id text,
  details jsonb not null default '{}'::jsonb,
  ip_address text,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_created on public.audit_logs (created_at desc);

-- -----------------------------------------------------------------------------
-- 10. Row-Level Security (Strict Private-by-Default Isolation)
-- -----------------------------------------------------------------------------
alter table public.document_collections enable row level security;
alter table public.documents enable row level security;
alter table public.document_pages enable row level security;
alter table public.document_versions enable row level security;
alter table public.processing_jobs enable row level security;
alter table public.processing_events enable row level security;
alter table public.entities enable row level security;
alter table public.entity_aliases enable row level security;
alter table public.entity_mentions enable row level security;
alter table public.document_relationships enable row level security;
alter table public.search_index_records enable row level security;
alter table public.access_entitlements enable row level security;
alter table public.audit_logs enable row level security;

-- Public read policies: ONLY approved, published, public, non-synthetic records
drop policy if exists "Public can view public collections" on public.document_collections;
create policy "Public can view public collections"
  on public.document_collections for select
  to anon, authenticated
  using (is_public = true);

drop policy if exists "Public can view approved published documents" on public.documents;
create policy "Public can view approved published documents"
  on public.documents for select
  to anon, authenticated
  using (
    publication_status = 'published'
    and review_status = 'approved'
    and access_level = 'public'
    and is_synthetic = false
  );

drop policy if exists "Public can view published pages of approved documents" on public.document_pages;
create policy "Public can view published pages of approved documents"
  on public.document_pages for select
  to anon, authenticated
  using (
    is_published = true
    and exists (
      select 1 from public.documents d
      where d.id = document_pages.document_id
        and d.publication_status = 'published'
        and d.review_status = 'approved'
        and d.access_level = 'public'
        and d.is_synthetic = false
    )
  );

drop policy if exists "Public can view public verified entities" on public.entities;
create policy "Public can view public verified entities"
  on public.entities for select
  to anon, authenticated
  using (is_public = true and is_verified = true);

-- All other tables (processing_jobs, processing_events, document_versions,
-- search_index_records, access_entitlements, audit_logs) have ZERO anon/public
-- policies and are accessible solely through server-side service_role calls.

-- Safe Public View: exposes approved transcription only (never raw_ocr_text or private paths)
create or replace view public.public_archive_pages
with (security_invoker = true) as
select
  p.id as page_id,
  p.document_id,
  p.page_number,
  p.public_image_path,
  p.approved_transcription,
  d.display_title,
  d.document_type,
  d.source_classification,
  d.document_date_raw,
  d.document_date_start,
  d.document_date_end,
  d.date_precision,
  d.collection_id,
  d.approved_metadata
from public.document_pages p
join public.documents d on d.id = p.document_id
where p.is_published = true
  and d.publication_status = 'published'
  and d.review_status = 'approved'
  and d.access_level = 'public'
  and d.is_synthetic = false;

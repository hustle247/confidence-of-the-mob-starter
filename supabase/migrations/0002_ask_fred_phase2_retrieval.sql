-- =============================================================================
-- ASK FRED — HISTORICAL RESEARCH ARCHIVE
-- Migration 0002: Phase 2 Retrieval, Conversations, Citations, Usage & Search
-- =============================================================================
-- Builds on 0001_ask_fred_phase1_archive.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. conversations
-- -----------------------------------------------------------------------------
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  visitor_hash text,
  user_id uuid,
  title text not null default 'New Research Session',
  model_used text,
  message_count integer not null default 0,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_conversations_visitor on public.conversations (visitor_hash, created_at desc);

drop trigger if exists trg_conversations_updated_at on public.conversations;
create trigger trg_conversations_updated_at
  before update on public.conversations
  for each row execute function public.ask_fred_set_updated_at();

-- -----------------------------------------------------------------------------
-- 2. messages
-- -----------------------------------------------------------------------------
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system')),
  content text not null,
  model_used text,
  insufficient_evidence boolean not null default false,
  latency_ms integer,
  input_tokens integer default 0,
  output_tokens integer default 0,
  estimated_cost_usd numeric(10,6) default 0,
  validation_summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_messages_conversation on public.messages (conversation_id, created_at asc);

-- -----------------------------------------------------------------------------
-- 3. citations (server-validated links to approved documents/pages only)
-- -----------------------------------------------------------------------------
create table if not exists public.citations (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.messages(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  page_id uuid references public.document_pages(id) on delete set null,
  page_number integer,
  page_verified boolean not null default false,
  document_title text not null,
  document_date_raw text,
  source_classification text not null default 'original_archive_document',
  excerpt text not null default '',
  internal_url text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_citations_message on public.citations (message_id);
create index if not exists idx_citations_document on public.citations (document_id);

-- -----------------------------------------------------------------------------
-- 4. user_feedback
-- -----------------------------------------------------------------------------
create table if not exists public.user_feedback (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.messages(id) on delete cascade,
  rating text not null check (rating in ('helpful', 'unhelpful', 'inaccurate', 'missing_citation')),
  comment text default '',
  visitor_hash text,
  created_at timestamptz not null default now()
);

create index if not exists idx_user_feedback_message on public.user_feedback (message_id);

-- -----------------------------------------------------------------------------
-- 5. usage_events (cost monitoring, rate limits, spend-cap enforcement)
-- -----------------------------------------------------------------------------
create table if not exists public.usage_events (
  id uuid primary key default gen_random_uuid(),
  event_type text not null check (
    event_type in ('qa_query', 'index_upload', 'ocr_page', 'vision_review', 'metadata_enrichment', 'search_box')
  ),
  provider text not null,
  model text,
  visitor_hash text,
  user_id uuid,
  document_id uuid references public.documents(id) on delete set null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  estimated_cost_usd numeric(10,6) not null default 0,
  latency_ms integer,
  status text not null default 'ok' check (status in ('ok', 'rate_limited', 'spend_capped', 'error')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_usage_events_created on public.usage_events (created_at desc);
create index if not exists idx_usage_events_visitor_day on public.usage_events (visitor_hash, created_at desc);

-- -----------------------------------------------------------------------------
-- 6. Row-Level Security (Strict server-side control)
-- -----------------------------------------------------------------------------
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.citations enable row level security;
alter table public.user_feedback enable row level security;
alter table public.usage_events enable row level security;

-- All Phase 2 tables are written and read via server-side API routes using
-- service_role credentials after rate-limiting and access validation.

-- -----------------------------------------------------------------------------
-- 7. Mode B: Search the Box — PostgreSQL Exact + FTS + Trigram Search Function
--    Strictly searches ONLY approved, published, public, non-synthetic pages.
-- -----------------------------------------------------------------------------
create or replace function public.search_archive_pages(
  query_text text default '',
  filter_document_type text default null,
  filter_source_classification text default null,
  filter_collection_id uuid default null,
  filter_date_from date default null,
  filter_date_to date default null,
  enable_fuzzy boolean default false,
  sort_mode text default 'relevance',
  result_limit integer default 50,
  result_offset integer default 0
)
returns table (
  page_id uuid,
  document_id uuid,
  page_number integer,
  display_title text,
  document_type text,
  source_classification text,
  document_date_raw text,
  document_date_start date,
  document_date_end date,
  date_precision text,
  collection_id uuid,
  match_type text,
  relevance_score real,
  excerpt text
)
language sql
stable
as $$
  with clean_q as (
    select nullif(trim(coalesce(query_text, '')), '') as q
  ),
  candidates as (
    select
      p.id as page_id,
      p.document_id,
      p.page_number,
      d.display_title,
      d.document_type,
      d.source_classification,
      d.document_date_raw,
      d.document_date_start,
      d.document_date_end,
      d.date_precision,
      d.collection_id,
      p.approved_transcription,
      case
        when cq.q is null then 'browse'
        when position(lower(cq.q) in lower(p.approved_transcription)) > 0
          or position(lower(cq.q) in lower(d.display_title)) > 0 then 'exact'
        when p.search_vector @@ websearch_to_tsquery('english', cq.q) then 'full_text'
        else 'approximate'
      end as match_type,
      case
        when cq.q is null then 1.0::real
        when position(lower(cq.q) in lower(p.approved_transcription)) > 0 then
          (2.0 + ts_rank_cd(p.search_vector, websearch_to_tsquery('english', cq.q)))::real
        when p.search_vector @@ websearch_to_tsquery('english', cq.q) then
          (1.0 + ts_rank_cd(p.search_vector, websearch_to_tsquery('english', cq.q)))::real
        when enable_fuzzy then
          greatest(similarity(d.display_title, cq.q), word_similarity(cq.q, p.approved_transcription))::real
        else 0.0::real
      end as relevance_score,
      case
        when cq.q is null then left(p.approved_transcription, 280)
        else ts_headline(
          'english',
          p.approved_transcription,
          websearch_to_tsquery('english', cq.q),
          'MaxWords=38, MinWords=12, StartSel=<<, StopSel=>>'
        )
      end as excerpt
    from public.document_pages p
    join public.documents d on d.id = p.document_id
    cross join clean_q cq
    where p.is_published = true
      and d.publication_status = 'published'
      and d.review_status = 'approved'
      and d.access_level = 'public'
      and d.is_synthetic = false
      and (filter_document_type is null or d.document_type = filter_document_type)
      and (filter_source_classification is null or d.source_classification = filter_source_classification)
      and (filter_collection_id is null or d.collection_id = filter_collection_id)
      and (filter_date_from is null or d.document_date_end >= filter_date_from or d.document_date_start >= filter_date_from)
      and (filter_date_to is null or d.document_date_start <= filter_date_to)
      and (
        cq.q is null
        or position(lower(cq.q) in lower(p.approved_transcription)) > 0
        or position(lower(cq.q) in lower(d.display_title)) > 0
        or p.search_vector @@ websearch_to_tsquery('english', cq.q)
        or (
          enable_fuzzy
          and (
            similarity(d.display_title, cq.q) > 0.25
            or word_similarity(cq.q, p.approved_transcription) > 0.35
          )
        )
      )
  )
  select
    page_id,
    document_id,
    page_number,
    display_title,
    document_type,
    source_classification,
    document_date_raw,
    document_date_start,
    document_date_end,
    date_precision,
    collection_id,
    match_type,
    relevance_score,
    excerpt
  from candidates
  order by
    case when sort_mode = 'date_asc' then document_date_start end asc nulls last,
    case when sort_mode = 'date_desc' then document_date_start end desc nulls last,
    relevance_score desc,
    page_number asc
  limit least(greatest(result_limit, 1), 100)
  offset greatest(result_offset, 0);
$$;

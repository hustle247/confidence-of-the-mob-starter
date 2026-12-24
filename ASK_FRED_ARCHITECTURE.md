# Ask Fred — System Architecture & Codebase Audit

> **Project:** Ask Fred AI-Powered Historical Research Archive  
> **Site:** `confidenceofthemob.com`  
> **Branch:** `feat/ask-fred-archive`  
> **Status:** Phase 0 Complete · Phase 1 Implemented (Local/Mock + Live-Ready Adapters)

---

## 1. Existing Codebase Audit Summary

An audit of the existing `confidence-of-the-mob-starter` repository identified the following foundation:

| Layer | Current State | Reuse / Action Plan |
| --- | --- | --- |
| **Framework** | Next.js `16.1.6` (Pages Router), React `19.2.4`, Tailwind CSS `3.4.1`, Node `22.x` | **Reuse as-is.** Add Ask Fred under `pages/admin/`, `pages/api/admin/archive/`, `components/admin/`, and `lib/ask-fred/`. |
| **Hosting & Analytics** | Vercel deployment (`@vercel/analytics`), GA4 (Consent Mode v2), Meta Pixel + CAPI (`lib/meta-capi.js`), `next-sitemap` postbuild | **Reuse & preserve.** Exclude `/admin/*` from `next-sitemap.config.js` and `robots.txt`. Never route large file uploads through Vercel serverless functions (4.5 MB payload limit). |
| **Database & Auth** | None. Existing `data/documents.json` (35 exhibits) is synced from a public Google Sheet (`scripts/sync-docs.js`) pointing to Google Drive links. | **Add Supabase PostgreSQL + Supabase Auth** (with local persistent JSON/HMAC-session dev mode when live credentials are absent). Keep `data/documents.json` and `/documents` working undisturbed during migration. |
| **AI SDK** | `@google/genai` `^1.30.0` is already installed. | **Reuse.** Replace the prototype `pages/api/ask-fred.js` (which hardcoded deprecated `gemini-1.5-flash` and had a response-access bug) in Phase 2/3 with validated File Search + citation verification. |
| **Commerce & Email** | `stripe` (`^23.1.0`) with `pages/api/stripe-webhook.js`, `resend`, `nodemailer`, Beehiiv (`lib/beehiiv.js`). | **Reuse.** Stripe webhook and book sales flows remain untouched; Phase 5 will link Stripe purchases to `access_entitlements`. |
| **Existing Ask Fred UI** | `pages/ask-fred.js` is a static preview page with 3 hardcoded sample interrogations linking to `/documents/{id}` and a newsletter CTA. Linked in header and footer (`components/Layout.js`). | **Preserve** behind feature flag `ASK_FRED_PUBLIC_PREVIEW_ENABLED=false` until Phase 3/4 launch approval. |
| **Design System** | Dark archival aesthetic: `ink` (`#161210`), `ink-2` (`#221c19`), `paper` (`#e7dcc3`), `paper-dim` (`#cfc3a8`), `stamp` (`#c8372d`), `text` (`#efe9dd`), `text-dim` (`#a89f8f`), `rule` (`#3a322c`). Fonts: `Libre Franklin` (display), `Source Serif 4` (body), `Special Elite` (typewriter). Classes: `.stamp`, `.eyebrow`, `.btn`, `.folder`. Authentic assets in `public/images/` (`thebox.jpg`, `timeline_document.jpg`, `archive/*-thumb.webp`). | **Reuse directly** across `/admin/archive`, `/ask-fred`, and `/archive/document/[id]`. Note: the site's actual accent color is archival stamp red (`#c8372d`) paired with warm manila paper (`#e7dcc3`); we match this existing palette faithfully. |
| **Admin Functionality** | None existed previously. | **Build `/admin/archive`** protected by server-verified admin authentication, `noindex, nofollow` headers, and role/allowlist checks. |

---

## 2. Two-System Architecture

Ask Fred splits into two isolated systems sharing one durable, vendor-independent archival core:

```
┌──────────────────────────────────────────────────────────────────────────┐
│                 SYSTEM A — PRIVATE ARCHIVE MANAGEMENT                    │
│                       (/admin/archive — Auth Required)                   │
│                                                                          │
│  Admin Browser ──(1) init──▶ Next.js API (/api/admin/archive/uploads)    │
│        │                                      │                          │
│        └──(2) Direct PUT (Signed URL)────────▶▼                          │
│                                      Private GCS Bucket                  │
│                                 archive/{uuid}/original/*                │
│                                               │                          │
│        ┌──(3) complete + SHA-256 dedupe ◀─────┘                          │
│        ▼                                                                 │
│  Durable Processing Job (Cloud Run Job / Local Worker)                   │
│    ├─ Native Text Extraction (TXT/MD/DOCX/text-PDF) OR                   │
│    │  Google Cloud Document AI Enterprise Document OCR                   │
│    ├─ Per-page Quality Assessment + Optional Gemini Vision Review        │
│    ├─ Metadata Enrichment (Extracted Facts vs AI Inferences)             │
│    └─ Persist raw OCR, pages, entities, audit logs -> Supabase Postgres  │
│                                               │                          │
│  Human Review (/admin/archive)                ▼                          │
│    ├─ Side-by-side scan vs raw OCR vs Vision suggestions                 │
│    ├─ Edit transcription/metadata, apply permanent redactions            │
│    └─ Approve & Publish selected pages                                   │
│           ├─ Write public derivatives -> Public GCS Bucket               │
│           ├─ Snapshot immutable version -> document_versions             │
│           └─ Queue Phase 2 Gemini File Search indexing                   │
└──────────────────────────────────────────────────────────────────────────┘
                                      │
                       Approved & Published ONLY
                     (RLS + Separate Public Bucket
                       + Approved-Only File Store)
                                      ▼
┌──────────────────────────────────────────────────────────────────────────┐
│                 SYSTEM B — PUBLIC RESEARCH EXPERIENCE                    │
│                 (/ask-fred & /archive/document/[id])                     │
│                                                                          │
│  MODE A: Ask Fred (AI RAG)          │  MODE B: Search the Box (SQL)      │
│  ├─ Input validation & rate limit   │  ├─ PostgreSQL FTS (tsvector)      │
│  ├─ Gemini File Search Store        │  ├─ Exact phrase & keyword search  │
│  ├─ Grounded answer generation      │  ├─ Trigram fuzzy match (pg_trgm)  │
│  ├─ Server-side citation & quote    │  ├─ Filter by entity/date/type     │
│  │  verification against Postgres   │  └─ Works even if Gemini is down   │
│  └─ Clickable /archive/document/id  │                                    │
└──────────────────────────────────────────────────────────────────────────┘
```

### Vendor Independence & Future AI Portability

The historical archive is proprietary IP and **never locked to any AI vendor**:
1. Original scans (`archive/{uuid}/original/`), page renders (`pages/`), raw OCR (`ocr/raw.json`, `ocr/raw.txt`), human-approved transcriptions (`reviewed/transcription.md`, `reviewed/pages.json`), and structured metadata (`metadata/metadata.json`) live permanently in private Google Cloud Storage + Supabase PostgreSQL.
2. AI retrieval indexes (`search_index_records`) are treated as **disposable, rebuildable projections** of approved PostgreSQL/GCS records.
3. Switching AI providers or upgrading Gemini models requires updating environment variables (`GEMINI_MODEL_FLASH`, `GEMINI_MODEL_PRO`, `GEMINI_EMBEDDING_MODEL`) and re-running the indexer — **never re-scanning or re-OCRing the archive**.
4. Full archive export (`GET /api/admin/archive/export`) produces a portable standard ZIP containing every original file, OCR output, approved transcription, and JSON metadata manifest.

---

## 3. Storage Architecture (Google Cloud Storage)

Two physically separate buckets enforce hard isolation between unapproved originals and public derivatives:

1. **Private Bucket** (`GCS_PRIVATE_BUCKET`, uniform bucket-level access, no public access):
   ```
   archive/{document_uuid}/
     original/original.{ext}       # Immutable, write-once
     pages/0001.webp               # Rendered page images
     ocr/raw.json                  # Full Document AI response (boxes, confidences)
     ocr/raw.txt                   # Raw extracted text
     reviewed/transcription.md     # Human-approved transcription
     reviewed/pages.json           # Per-page approved text + redaction spans
     metadata/metadata.json        # Structured extracted + approved metadata
   ```
2. **Public Approved Bucket** (`GCS_PUBLIC_BUCKET`, only populated on explicit publication approval; served via short-lived signed URLs or authenticated proxy — raw bucket URLs are never exposed):
   ```
   archive/{document_uuid}/
     public/approved.pdf           # Redacted, approved pages only
     public/thumbnail.webp         # Approved cover thumbnail
     public/pages/0001.webp        # Only approved/redacted published pages
   ```

**Redaction Guarantee:** Redactions permanently replace sensitive text with `[REDACTED]` in `reviewed/*`, `public/*`, approved metadata, PostgreSQL searchable `tsvector` columns, and the Gemini File Search store, while keeping `original/*` and `ocr/raw.*` strictly preserved in the private bucket.

---

## 4. Database Design (Supabase PostgreSQL)

Migration: [supabase/migrations/0001_ask_fred_phase1_archive.sql](file:///Users/edwardinserra/Library/Mobile%20Documents/com~apple~CloudDocs/Confidence%20of%20The%20Mob/Website/github/confidence-of-the-mob-starter/supabase/migrations/0001_ask_fred_phase1_archive.sql)

### Phase 1 Core Tables
- `document_collections` — Curated folders/collections (e.g., *Operation Daily Double*, *Special Project Four*).
- `documents` — Master archival record with UUID, immutable `original_filename`, `sha256_checksum`, `document_type`, `source_classification`, flexible historical dates (`document_date_raw`, `document_date_start`, `document_date_end`, `date_precision`), quality metrics, workflow states (`ocr_status`, `review_status`, `publication_status`, `indexing_status`), `access_level`, separate `extracted_metadata`, `inferred_metadata`, and `approved_metadata` JSONB columns, `sensitivity_flags`, `redaction_applied`, and `is_synthetic` safety flag.
- `document_pages` — Permanent page UUID per page, `raw_ocr_text` (private), `vision_transcription_text` (private), `vision_discrepancies` (JSONB), `approved_transcription` (redacted & approved), `redactions` (JSONB), `is_published`, plus generated `search_vector` (`tsvector`) and `pg_trgm` GIN index for Mode B Search the Box.
- `document_versions` — Immutable version snapshots created on every approval, edit, redaction, or publication change.
- `processing_jobs` — Durable queue with `idempotency_key`, exponential backoff (`attempt_count`, `max_attempts`, `next_retry_at`), `status` (`queued`, `running`, `succeeded`, `failed`, `cancelled`), `cost_estimate_usd`, and `last_error`.
- `processing_events` — Append-only timeline of every stage transition.
- `entities`, `entity_aliases`, `entity_mentions`, `document_relationships` — Structured historical knowledge graph (people, organizations, locations, events). **Entities are never auto-merged by name similarity**; human curation is required for identity merges.
- `search_index_records` — Provider-agnostic tracking of external vector/RAG index sync state (`provider`, `store_id`, `provider_document_id`, `version_indexed`, `status`).
- `access_entitlements` — Stripe-compatible access tier mapping (`anonymous`, `free_user`, `book_purchaser`, `premium_researcher`, `institutional`, `admin`) ready for Phase 5.
- `audit_logs` — Immutable administrative audit trail.

### Row-Level Security (RLS)
- RLS is **enabled on every table**.
- Anonymous/public queries can **only** read:
  - `documents` where `publication_status = 'published' AND review_status = 'approved' AND access_level = 'public' AND is_synthetic = false`.
  - `document_pages` where `is_published = true` and parent document meets the public policy above (and public queries select `approved_transcription`, never `raw_ocr_text`).
- All admin mutations and private archive reads run exclusively on the server with `SUPABASE_SERVICE_ROLE_KEY` after verifying admin authentication.

---

## 5. Third-Party Services & Verified 2026 Capabilities / Limits

| Service | Purpose | Verified Capabilities & Constraints |
| --- | --- | --- |
| **Google Gemini File Search API** (`@google/genai`) | Phase 2/3 managed RAG | Free storage & query-time embeddings; `$0.15 / 1M` indexing tokens; 100 MB max per file; 1 GB (Free) / 10 GB (Tier 1) / 100 GB (Tier 2) store limits; recommended <20 GB per store. Supported models: `gemini-3.8-flash`, `gemini-3.5-flash-lite`, `gemini-3.1-pro-preview`. Embedding model: `gemini-embedding-2` (or `gemini-embedding-001`). **CRITICAL:** Must use **Paid Tier** so proprietary archive documents are NOT used by Google to improve products. |
| **Google Cloud Document AI — Enterprise Document OCR** | Phase 1 scanned document OCR | 1,000 pages/mo free, then `$1.50 / 1,000` pages. Synchronous limit: **15 pages** (30 imageless); Asynchronous batch limit: **500 pages**. Max image resolution: 40 MP. Native text files bypass OCR to save cost. |
| **Google Cloud Storage** | Permanent private & public buckets | Regional Standard ~$0.020/GB/mo (5 GB always-free in `us-central1`/`us-east1`/`us-west1`). V4 Signed URLs allow direct browser-to-GCS uploads bypassing Vercel's 4.5 MB body cap. |
| **Supabase PostgreSQL + Auth** | Primary DB, FTS, Auth | Free tier (500 MB DB, pauses after 7 days inactivity — dev only); Pro tier ($25/mo, 8 GB DB, daily backups, no auto-pause — recommended for production). Supports `pg_trgm`, `unaccent`, `tsvector`, and RLS. |
| **Google Cloud Run Jobs** | Durable background worker | Always-free tier: 240,000 vCPU-s & 450,000 GiB-s per month. Handles large multi-page PDFs (up to 500 pages) without hitting Vercel serverless timeouts. |
| **Vercel** | Existing web & API hosting | 4.5 MB request payload limit (handled via signed URLs); 250 MB uncompressed bundle cap (mitigated by using direct REST/crypto adapters instead of bloated gRPC client libraries). |

---

## 6. Key Technical Limitations & Mitigations

1. **Vercel 4.5 MB Request Limit:** Solved via 2-step direct-to-storage signed PUT uploads (`/api/admin/archive/uploads/init` → direct PUT to GCS → `/api/admin/archive/uploads/complete`).
2. **Document AI Sync 15-Page Limit:** Pipeline checks page count; documents ≤15 pages use fast online processing, while 16–500 page PDFs route through async Cloud Run Job batch processing.
3. **Gemini API Free Tier Data Retention:** Enforced via documentation and startup check — production mode warns/blocks unless paid-tier acknowledgement (`GEMINI_PAID_TIER_CONFIRMED=true`) is set.
4. **Historical Spelling & Handwritten OCR Noise:** Solved via dual-pass OCR + Gemini Vision discrepancy flagging (`vision_discrepancies`) + PostgreSQL `pg_trgm` fuzzy matching in Mode B.
5. **Citation Hallucination Risk (Phase 2/3):** Every AI answer will pass through server-side citation verification mapping provider document IDs and page markers deterministically back to approved PostgreSQL `document_pages`, rejecting unverified page numbers or quotations.
6. **Vercel Serverless Bundle Size:** Using pure Node `crypto` for GCS V4 signing, Google OAuth2 Service Account JWTs, DOCX XML extraction, and ZIP archive exports avoids heavy native/gRPC dependencies.

---

## 7. Application Module Layout (Phase 1)

```
lib/ask-fred/
  config.js              # Env vars, feature flags, model names, thresholds, limits
  constants.js           # Document types, source classifications, status enums
  auth.js                # Admin authentication (Supabase Auth JWT + HMAC session)
  file-validation.js     # Magic-byte validation, SHA-256 checksum, size/type limits
  storage.js             # Permanent archive storage (GCS V4 signed URLs + Local FS)
  db.js                  # Repository adapter (Supabase PostgREST + Local JSON store)
  fixtures.js            # Clearly labeled SYNTHETIC fixtures for dev/testing
  pipeline.js            # Durable 6-step processing pipeline with retries & backoff
  redaction.js           # Safe redaction engine (never mutates original/raw OCR)
  export.js              # Pure-Node PKZIP full archive exporter
  processors/
    native-text.js       # TXT, Markdown, DOCX (ZIP/XML), native PDF text extractor
    document-ai.js       # Google Document AI Enterprise OCR (live REST + mock)
    vision-review.js     # Gemini Vision secondary review & discrepancy detector
    metadata-enricher.js # Extracted facts vs AI inferences + PII sensitivity flags

workers/
  process-archive-job.js # Standalone Cloud Run Job worker entry point

pages/admin/
  archive.js             # Protected Admin Archive Dashboard (noindex)

pages/api/admin/archive/
  auth.js                # Login / Logout / Session check
  overview.js            # Dashboard KPIs & recent activity
  documents/index.js     # List & filter documents
  documents/[id].js      # Detail, edit, redact, approve, publish, unpublish
  documents/[id]/reprocess.js # Trigger reprocessing
  documents/bulk.js      # Bulk approval / privacy / collection updates
  uploads/init.js        # Validate & issue signed direct-to-storage upload URL
  uploads/complete.js    # Verify bytes, SHA-256 dedupe, enqueue processing
  local-upload.js        # Dev-only direct upload target (bodyParser: false)
  file.js                # Short-lived signed token preview streamer (dev/proxy)
  jobs/index.js          # Job queue status list
  jobs/[id]/retry.js     # Retry failed job
  jobs/[id]/cancel.js    # Cancel queued/running job
  collections/index.js   # List & create collections
  export.js              # Download full portable ZIP archive

supabase/migrations/
  0001_ask_fred_phase1_archive.sql
```

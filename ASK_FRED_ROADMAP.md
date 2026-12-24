# Ask Fred — Implementation Roadmap

## Phase 0 — Architecture & Audit ✅ Complete
- [x] Full audit of existing Next.js 16 / Tailwind / Vercel / Stripe / SEO codebase
- [x] Official 2026 API capability, quota, data-privacy, and pricing verification
- [x] Development branch created (`feat/ask-fred-archive`)
- [x] Repository documentation (`ARCHITECTURE`, `SETUP`, `ADMIN_GUIDE`, `EVALUATION`, `COSTS`, `ROADMAP`)
- [x] `.env.example`, feature flags, and crawler exclusion for `/admin/*`

## Phase 1 — Private Archive Management ✅ Implemented (Dev/Mock + Live Adapters)
- [x] Normalized PostgreSQL migration with FTS, trigram indexes, and strict RLS (`supabase/migrations/0001_ask_fred_phase1_archive.sql`)
- [x] Protected admin dashboard at `/admin/archive` matching site archival design system
- [x] Admin authentication (Supabase Auth JWT + local HMAC-signed session fallback)
- [x] Direct-to-storage signed upload workflow (GCS V4 signed PUT + local dev signed receiver)
- [x] Magic-byte file validation (PDF, JPG, PNG, TIFF, TXT, DOCX, MD) & SHA-256 duplicate detection
- [x] Durable background processing pipeline with automatic retries, exponential backoff, cancel/retry controls, and standalone Cloud Run Job worker
- [x] Native text extraction (TXT/MD/DOCX/text-PDF) + Document AI Enterprise OCR adapter
- [x] Quality threshold assessment + Gemini Vision secondary transcription & discrepancy flagging
- [x] Metadata enrichment separating extracted facts from AI inferences + PII sensitivity alerts
- [x] Side-by-side scan & transcription review UI, safe redaction engine, per-page publishing, and bulk actions
- [x] Full portable ZIP archive export
- [x] Automated unit & API integration test suite using clearly labeled synthetic fixtures

## Phase 2 — AI Indexing & Retrieval ✅ Implemented (Mock + Live Gemini File Search Ready)
- [x] Phase 2 PostgreSQL migration (`0002_ask_fred_phase2_retrieval.sql`) for conversations, messages, citations, feedback, usage telemetry, and `search_archive_pages` RPC
- [x] Gemini File Search Store integration (`create`, `uploadToFileSearchStore`, LRO polling, `delete`, plus local mock store)
- [x] Deterministic page-marker embedding (`[[DOC_ID:... | PAGE_NUM:... | PAGE_ID:...]]`) from approved/redacted pages only
- [x] Single-document reindexing and full archive index rebuild without repeating OCR
- [x] Immediate index removal & cache invalidation on unpublish/redaction
- [x] 20-rule controlled Ask Fred system prompt & prompt-injection defenses
- [x] Server-side citation & direct-quotation verification engine (zero fabricated quotes, zero private leaks, document-level downgrade when page unverified)
- [x] Mode B "Search the Box" independent exact/phrase/fuzzy search engine
- [x] Usage tracking, visitor rate limits, concurrency guard, and daily spend-cap enforcement
- [x] Admin AI Search Index & Retrieval Verification Lab inside `/admin/archive`
- [ ] Provision live Supabase, GCS, Document AI, and Paid-Tier Gemini credentials (when founder approves)

## Phase 3 — Public Research Interface ✅ Implemented (Gated Behind Private Preview Flag)
- [x] Upgraded `/ask-fred` with authentic Confidence of The Mob archival design, `/images/thebox.jpg`, clear AI research assistant disclosure, and safe private preview gating (`ASK_FRED_PUBLIC_PREVIEW_ENABLED=false`, auto-unlocked for signed-in admin preview)
- [x] Mode A — Ask Fred conversational research UI (`AskFredChat.js`) with verified citations, source classification badges, suggested follow-ups, copy answer, new conversation, feedback controls, and graceful Mode B fallback
- [x] Mode B — Search the Box (`SearchTheBoxPanel.js`) with exact `"phrase"` & keyword search, category/source/collection/date filters, fuzzy matching toggle, sorting, exact vs approximate match badges, and page-level excerpts
- [x] Internal Citation & Document Viewer at `/archive/document/[id]?page=N` with scan/transcription/side-by-side views, zoom controls, passage highlighting, redaction notices, and zero private URL exposure
- [x] Public API endpoints (`/api/ask-fred`, `/api/archive/search`, `/api/archive/document/[id]`, `/api/archive/file`, `/api/archive/feedback`) with rate limiting, prompt-injection blocking, and strict approved-only access enforcement

## Phase 4 — Testing & Launch Preparation ✅ Automated Harnesses Complete (Awaiting Live Pilot & Sign-Off)
- [x] 50-question synthetic benchmark suite across all 6 required categories (`evals/synthetic-benchmark.json`)
- [x] Repeatable automated evaluation runner (`npm run eval:ask-fred`) verifying >=95% retrieval, 100% approved citations, 0 fabricated quotes, 0 unsupported unanswerable answers, 0 private leaks, and <10s latency
- [x] Security, path-traversal, canary disclosure, and visitor rate-limit automated tests (`tests/ask-fred-phase4.test.mjs`)
- [x] Portable ZIP backup & recovery verification script (`npm run verify:backup`)
- [x] Production readiness & go-live checklist added to `ASK_FRED_SETUP.md`
- [ ] Run live 100-page real-archive pilot & founder private beta sign-off before production deployment

## Phase 5 — Future Commercialization & Product Expansion
- [ ] User accounts & book-purchaser verification linked to existing Stripe Checkout webhook
- [ ] Subscription plans & tiered access entitlements (`access_entitlements`)
- [ ] Interactive historical timelines, people profiles, relationship graphs, geographic maps, curated case files, saved research workspaces, and podcast companion links

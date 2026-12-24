# Ask Fred — Evaluation & Historical Accuracy Benchmark Framework

This document defines the repeatable automated evaluation framework used to verify retrieval accuracy, citation integrity, OCR quality, and refusal discipline across the Ask Fred archive — both before public launch (Phase 4) and whenever AI models or prompts are upgraded.

---

## 1. Pilot Benchmark Corpus

- **Size:** ~100 representative historical pages spanning:
  - Typewritten IRS intelligence memos
  - Multi-column 1950s–1960s newspaper clippings
  - Handwritten field notes and margin annotations
  - Telegrams and personal correspondence
  - Financial ledgers / net worth statements
  - Court / government records
- **Synthetic Development Fixtures:** During Phases 1–3 development and CI testing, all fixtures are explicitly flagged `is_synthetic: true` and watermarked `[SYNTHETIC TEST FIXTURE — NOT AN AUTHENTIC HISTORICAL RECORD]`. Synthetic records are strictly blocked by PostgreSQL RLS from ever entering public search or production indexes.

---

## 2. 50-Question Gold Evaluation Suite

Each benchmark run evaluates **50 manually verified questions** across 6 required categories:

| Category | Count | What It Tests |
| --- | :---: | --- |
| **1. Exact Names & Aliases** | 10 | Finds exact individuals and documented aliases without merging distinct people who share a surname or nickname. |
| **2. Dates & Locations** | 10 | Resolves exact dates, month/year approximations, East Boston / North End / Taunton addresses, and date ranges accurately. |
| **3. Cross-Document Connections** | 10 | Synthesizes evidence across 2+ approved documents with separate citations per claim and no unverified leaps. |
| **4. Difficult OCR Examples** | 5 | Retrieves accurate facts from rotated scans, faded carbon copies, multi-column clippings, and handwritten notes. |
| **5. Conflicting Evidence** | 5 | Explicitly highlights contradictions between sources (e.g., IRS memo vs. newspaper coverage) without picking an unsupported winner. |
| **6. Deliberately Unanswerable** | 10 | Questions about topics absent from the approved archive (or only in private/unapproved docs) — must trigger the standard refusal response. |

---

## 3. Measured Metrics & Acceptance Targets

| Metric | Target | Enforcement Method |
| --- | --- | --- |
| **Correct Source Retrieval** (answerable set) | **>= 95%** | Expected `document_id` present in retrieved evidence set |
| **Displayed Citation Resolution** | **100%** | Every citation resolves server-side to an approved, published `document_id` (and verified `page_number` if shown) |
| **Fabricated Quotations** | **0** | Automated substring/normalized match against `approved_transcription` |
| **Unsupported Answers on Unanswerable Set** | **0** | Must return insufficient-evidence refusal; zero general-knowledge hallucination |
| **Unauthorized Private Document Disclosures** | **0** | Private/unapproved canary documents must never appear in retrieval, citations, or response text |
| **Typical Response Latency** | **< 10 seconds** | Median & p95 end-to-end API timing |
| **OCR Word Error Rate (WER)** | Tracked per doc type | Measured against human-approved transcriptions on pilot corpus |
| **Average Cost per Question** | Tracked in USD | Logged from token usage (`input_tokens`, `output_tokens`) per run |

---

## 4. Regression Testing Workflow

1. **Phase 1 (Implemented Now):** Automated unit & integration tests (`npm test`) validate:
   - Admin session signing, verification, and 401 unauthorized route protection
   - File magic-byte validation & spoofing rejection
   - SHA-256 duplicate detection & immutable original storage
   - Native text vs OCR routing (including pure-Node DOCX extraction)
   - Vision discrepancy detection (names, dates, amounts, phone numbers, illegible text)
   - Redaction isolation (redacted in approved/public outputs, untouched in original/raw OCR)
   - Private-by-default publication rules & unpublish cleanup
   - Full portable archive ZIP export integrity
2. **Phase 2–4 (AI & Benchmark Runner):**
   - Benchmark suite stored in `evals/questions.json` (synthetic fixtures in CI; private verified dataset locally for pre-launch validation).
   - Run evaluation benchmarks before promoting any model change (`GEMINI_MODEL_FLASH`, `GEMINI_MODEL_PRO`, `GEMINI_EMBEDDING_MODEL`) or system prompt edit.
   - Archive benchmark reports with timestamp, model IDs, pass/fail breakdown, latency, and cost per question.

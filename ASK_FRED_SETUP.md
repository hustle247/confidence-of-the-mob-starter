# Ask Fred — Setup & Configuration Guide

This guide walks you through running Ask Fred locally (zero cost, zero external credentials required) and configuring every external cloud service when you are ready to connect live infrastructure.

> **Safety Rule:** Never commit `.env.local` or service account JSON keys to Git. Never upload real historical documents until you have switched Gemini to the **Paid Tier** and verified private GCS buckets and Supabase RLS.

---

## Part 1 — Local Development (Zero Cost, Works Immediately)

Out of the box, Ask Fred runs in `ASK_FRED_PROVIDER_MODE=mock` using:
- Local persistent database: `.ask-fred-local/db.json` (gitignored)
- Local private & public storage folders: `.ask-fred-local/private/` and `.ask-fred-local/public/` (gitignored)
- Clearly labeled **SYNTHETIC** sample documents (never real historical records)
- Mock Document AI OCR, Gemini Vision discrepancy review, and metadata enrichment

### Quick Start
1. Copy `.env.example` to `.env.local` (or add the `ASK_FRED_*` variables to your existing `.env.local`).
2. Start the dev server:
   ```bash
   npm run dev
   ```
3. Visit `http://localhost:3000/admin/archive`.
4. Sign in with the local dev credentials configured in `.env.local` (defaults in non-production mock mode: `admin@confidenceofthemob.com` / `dev-archive-local-only`).
5. Run automated tests:
   ```bash
   npm test
   ```

---

## Part 2 — Configuring Live Cloud Services (When Ready)

### 1. Supabase (PostgreSQL Database + Authentication)

1. Go to [https://supabase.com](https://supabase.com) and create a new project (choose a US East region close to Vercel `iad1`, e.g., `us-east-1`).
   - **Dev/Pilot:** Free tier works for testing (note: pauses after 7 days of inactivity).
   - **Production:** Upgrade to **Pro ($25/mo)** for 8 GB storage, daily automated backups, and no auto-pausing.
2. In the Supabase Dashboard, open **SQL Editor** and run the migration file:
   - [supabase/migrations/0001_ask_fred_phase1_archive.sql](file:///Users/edwardinserra/Library/Mobile%20Documents/com~apple~CloudDocs/Confidence%20of%20The%20Mob/Website/github/confidence-of-the-mob-starter/supabase/migrations/0001_ask_fred_phase1_archive.sql)
3. Enable Admin Auth:
   - Go to **Authentication → Users → Add User** and create your admin email/password account (disable public signups in **Authentication → Providers → Email** for Phase 1).
4. Copy your credentials from **Project Settings → API Keys**:
   - `SUPABASE_URL` → Project URL
   - `SUPABASE_PUBLISHABLE_KEY` → Publishable key (`sb_publishable_...`)
   - `SUPABASE_SECRET_KEY` → Secret key (`sb_secret_...`, **server-only, never prefix with `NEXT_PUBLIC_`**)
   - `ASK_FRED_ADMIN_EMAILS` → your admin email address (comma-separated if more than one)

---

### 2. Google Cloud Project, Cloud Storage & Service Account

1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create a project (e.g., `confidence-of-the-mob-archive`) with billing enabled.
2. Enable these APIs under **APIs & Services → Library**:
   - **Cloud Storage API**
   - **Cloud Document AI API**
   - **Cloud Run Admin API** (for Phase 1/2 background jobs)
3. Create **two separate GCS buckets** in a single US region (e.g., `us-east1` or `us-central1`):
   - **Private Originals Bucket** (e.g., `cotm-archive-private`):
     - Access control: **Uniform**
     - Public access prevention: **Enforced**
     - Object Versioning: **Enabled** (protects original historical scans from accidental deletion)
   - **Public Approved Bucket** (e.g., `cotm-archive-public`):
     - Access control: **Uniform**
     - Public access prevention: **Enforced** (served via short-lived signed URLs, not open bucket listing)
4. Configure CORS on your **Private Bucket** so your browser can upload directly via V4 Signed PUT URLs:
   Save `gcs-cors.json`:
   ```json
   [
     {
       "origin": ["https://www.confidenceofthemob.com", "http://localhost:3000"],
       "method": ["PUT", "GET", "HEAD", "OPTIONS"],
       "responseHeader": ["Content-Type", "x-goog-meta-original-filename"],
       "maxAgeSeconds": 3600
     }
   ]
   ```
   Apply with gcloud CLI:
   ```bash
   gcloud storage buckets update gs://YOUR_PRIVATE_BUCKET --cors-file=gcs-cors.json
   ```
5. Create a dedicated Service Account (**IAM & Admin → Service Accounts**):
   - Name: `ask-fred-archive-worker`
   - Grant least-privilege roles:
     - `Storage Object Admin` on `cotm-archive-private` and `cotm-archive-public`
     - `Document AI API User` on the project
   - Create a JSON key (**Keys → Add Key → JSON**) and extract:
     - `GCP_PROJECT_ID` (`project_id`)
     - `GCP_SERVICE_ACCOUNT_EMAIL` (`client_email`)
     - `GCP_SERVICE_ACCOUNT_PRIVATE_KEY` (`private_key` — preserve `\n` escapes in env vars)
   - Set `GCS_PRIVATE_BUCKET` and `GCS_PUBLIC_BUCKET`.

---

### 3. Google Cloud Document AI (Enterprise Document OCR)

1. In Google Cloud Console, go to **Document AI → Processor Gallery**.
2. Select **Enterprise Document OCR** and click **Create Processor**.
   - Name: `ask-fred-enterprise-ocr`
   - Region: `us` (matches your US buckets)
3. Copy the **Processor ID** from the processor details page and set:
   - `GCP_DOCUMENT_AI_LOCATION=us`
   - `GCP_DOCUMENT_AI_PROCESSOR_ID=<your-processor-id>`

---

### 4. Google Gemini API (Paid Tier Required for Proprietary Archive)

1. Go to [Google AI Studio](https://aistudio.google.com/) and link a **Cloud Billing Account (Paid Tier)**.
   - **IMPORTANT:** Do **not** transmit real historical archive documents on the Gemini Free Tier, as free-tier requests may be used by Google to improve products. Paid Tier requests are not used for model training.
2. Create an API key and set:
   - `GEMINI_API_KEY=<your-paid-tier-api-key>`
   - `GEMINI_PAID_TIER_CONFIRMED=true`
   - `GEMINI_MODEL_FLASH=gemini-3.8-flash`
   - `GEMINI_MODEL_FAST=gemini-3.5-flash-lite`
   - `GEMINI_MODEL_PRO=gemini-3.1-pro-preview`
   - `GEMINI_EMBEDDING_MODEL=gemini-embedding-2`
   - `GEMINI_FILE_SEARCH_STORE_ID=` (created in Phase 2)

---

### 5. Google Cloud Run Jobs (Optional for Small Pilot, Recommended for Large Batches)

For documents over 15 pages or large multi-document batches:
1. Build and push the worker container running `node workers/process-archive-job.js`.
2. Create a Cloud Run Job (`ask-fred-ocr-worker`) with 1 vCPU / 1 GiB RAM, 15-minute task timeout, max retries = 3, and the same server environment variables.
3. Configure `CLOUD_RUN_JOB_TRIGGER_URL` / `CLOUD_RUN_JOB_NAME` when ready to offload background processing from Vercel.

---

### 6. Vercel Deployment Variables

1. In Vercel Project Settings → **Environment Variables**, add all required server variables from `.env.example` scoped to **Preview** first (never push straight to Production until Phase 4 approval).
2. Generate a strong 64-character random hex string for `ASK_FRED_SESSION_SECRET`:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
3. Keep `ASK_FRED_PUBLIC_PREVIEW_ENABLED=false` until you approve public launch.
4. Set `ASK_FRED_PROVIDER_MODE=live` only when Supabase, GCS, Document AI, and Paid-Tier Gemini credentials are all verified.

---

## Part 3 — Production Readiness & Go-Live Checklist (Phase 4)

Complete every item before merging `feat/ask-fred-archive` into `main` or setting `ASK_FRED_PUBLIC_PREVIEW_ENABLED=true`:

- [ ] **Migrations Applied:** Both `0001_ask_fred_phase1_archive.sql` and `0002_ask_fred_phase2_retrieval.sql` ran cleanly in Supabase SQL Editor.
- [ ] **Supabase Production Tier:** Upgraded to Supabase Pro (`$25/mo`) with daily backups enabled and no 7-day auto-pause.
- [ ] **RLS Verified:** Confirm anonymous `anon` key cannot query any row in `documents` where `publication_status != 'published'` or `is_synthetic = true`.
- [ ] **Private & Public GCS Buckets Isolated:** Object Versioning enabled on `GCS_PRIVATE_BUCKET`; CORS configured for direct uploads; public listing disabled on both buckets.
- [ ] **Gemini Paid Tier Confirmed:** Cloud Billing linked in AI Studio and `GEMINI_PAID_TIER_CONFIRMED=true` set so proprietary archive content is never used for training.
- [ ] **Spend Cap & Rate Limits Configured:** `ASK_FRED_DAILY_SPEND_CAP_USD`, `ASK_FRED_ANON_QUESTIONS_PER_DAY`, and `ASK_FRED_SESSION_SECRET` (64-char random hex) set in Vercel.
- [ ] **100-Page Real Pilot Evaluation Passed:** Run `node scripts/run-ask-fred-eval.mjs --live --dataset=<your-private-50q.json>` and confirm >=95% retrieval accuracy, 100% approved citation resolution, 0 fabricated quotes, 0 private canary leaks, and <10s median latency.
- [ ] **Backup Drill Verified:** Download `GET /api/admin/archive/export` and verify with `npm run verify:backup`.
- [ ] **Founder Sign-Off:** Review `/admin/archive` and `/ask-fred` on a Vercel Preview deployment before approving production launch.


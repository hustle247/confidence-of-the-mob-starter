# Ask Fred — Operating Cost Model & Pricing Validation

> **Pricing Verified:** December 2026 against official Google Cloud, Google AI (Gemini API), Supabase, and Vercel documentation.  
> **Target Budget:** **$25 – $50 / month** at low-to-moderate public usage.

---

## 1. Verified Unit Pricing (2026)

| Service | Free Tier / Included | Paid Unit Rate | Notes |
| --- | --- | --- | --- |
| **Supabase PostgreSQL + Auth** | Free: 500 MB DB, 50K MAUs *(pauses after 7 days inactivity)* | **Pro: $25/mo** (includes $10 Micro compute credit, 8 GB DB, 100K MAUs, daily backups) | Use Free only for dev/pilot; Pro ($25/mo) recommended for production reliability. |
| **Google Cloud Storage (Standard, US Regional)** | 5 GB-month always free (`us-central1`/`us-east1`/`us-west1`) | **$0.020 / GB / mo** storage; Class A $0.005/1k, Class B $0.0004/1k; ~$0.12/GB egress | 20 GB of scans + page WebPs ≈ **$0.30/mo** after free tier. |
| **Google Cloud Document AI — Enterprise OCR** | **1,000 pages / mo free** | **$1.50 / 1,000 pages** ($0.0015/page) for 1k–5M pages/mo | Native text PDFs/TXT/DOCX skip OCR ($0). One-time cost per document — never repeated on model upgrades. |
| **Google Cloud Run Jobs** | **240,000 vCPU-s & 450,000 GiB-s / mo always free** | $0.018 / 1k vCPU-s; $0.002 / 1k GiB-s | Easily stays **$0/mo** for solo archive ingestion workloads. |
| **Gemini File Search API (Managed RAG)** | **Storage: Free** · **Query embeddings: Free** (10 GB store on Tier 1 Paid) | Indexing embeddings: **$0.15 / 1M tokens** | One-time indexing cost per published document (~500 tokens/page → 10,000 pages ≈ $0.75 total). |
| **Gemini API Generation (Paid Tier)** | *Do NOT use Free Tier for proprietary archive data* | **`gemini-3.5-flash-lite`**: ~$0.30 in / $2.50 out per 1M tokens<br>**`gemini-3.8-flash`**: $0.75 in / $3.75 out (intro thru Dec 31, 2026) → **$1.50 in / $7.50 out** (Jan 2027)<br>**`gemini-3.1-pro-preview`**: $2.00 in / $12.00 out per 1M tokens | Paid tier guarantees archive content is **not used to improve Google products**. |
| **Vercel Hosting** | Existing site deployment (Hobby: $0 non-commercial / Pro: $20/mo commercial) | Already covered by existing website hosting | Commercial monetization (book sales / future subscriptions) requires Vercel Pro ($20/mo) if not already on Pro. |

---

## 2. Monthly Operating Cost Scenarios

### Scenario A — Development & Pilot (100–500 Pages, Private Testing)
- Supabase Free (dev): `$0.00`
- GCS (under 5 GB free tier): `$0.00`
- Document AI Enterprise OCR (under 1,000 pages/mo free tier): `$0.00`
- Cloud Run Jobs (under always-free tier): `$0.00`
- Gemini Paid Tier (vision review + metadata + 200 test questions): `~$1.50`
- **Total Pilot Incremental Cost:** **~$1.50 / month**

### Scenario B — Low-Usage Public Launch (Target: $25–$50/mo)
*Assumptions:* 2,000 archival pages stored (~15 GB in GCS), 300 new pages processed/month, 1,500 public Ask Fred questions/month (avg 4,000 input tokens retrieved + 600 output tokens on `gemini-3.8-flash` at 2027 standard rates), plus unlimited Mode B PostgreSQL searches.

| Line Item | Calculation | Est. Monthly Cost |
| --- | --- | ---: |
| **Supabase Pro** | 1 Micro project, 8 GB DB, daily backups | **$25.00** |
| **Google Cloud Storage** | ~15 GB total (5 GB free + 10 GB × $0.02) + ~10 GB egress | **$1.40** |
| **Document AI Enterprise OCR** | 300 new pages/mo (within 1,000 free pages/mo) | **$0.00** |
| **Gemini Vision Secondary Review** | ~60 low-confidence pages/mo (~20% of uploads) | **$0.45** |
| **Gemini File Search Indexing** | 300 pages × ~500 tokens @ $0.15/1M | **$0.03** |
| **Gemini Q&A (`gemini-3.8-flash` standard 2027)** | 1,500 Qs × (4K in @ $1.50/1M + 0.6K out @ $7.50/1M) = $9.00 + $6.75 | **$15.75** |
| **Cloud Run Jobs** | Well within 240k vCPU-s free tier | **$0.00** |
| **Total Incremental Monthly Cost** | *(excluding existing Vercel hosting)* | **~$42.63 / mo** |

> **Cost-Saving Lever:** Routing standard questions to `gemini-3.5-flash-lite` ($0.30 in / $2.50 out) drops the 1,500-question generation line from `$15.75` to **`$4.05/mo`**, bringing total monthly cost to **~$30.93 / mo**.

### Scenario C — One-Time Bulk Archive Digitization (5,000 Pages)
- Document AI Enterprise OCR: 1,000 free + 4,000 × $0.0015 = **$6.00 one-time**
- Gemini Vision Review (~20% difficult pages = 1,000 pages): **~$7.50 one-time**
- Metadata Enrichment (5,000 pages batched on Flash-Lite): **~$2.50 one-time**
- File Search Initial Indexing (~2.5M tokens @ $0.15/1M): **~$0.38 one-time**
- **Total One-Time Digitization for 5,000 Pages:** **~$16.38 total**

---

## 3. Built-In Cost Guardrails

1. **Native Text Short-Circuit:** TXT, Markdown, DOCX, and text-layer PDFs bypass Document AI OCR completely.
2. **SHA-256 Duplicate Prevention:** Re-uploading an existing file never triggers paid OCR or AI processing.
3. **Configurable Daily Spend Cap:** `ASK_FRED_DAILY_SPEND_CAP_USD` (default `$5.00/day`) tracks estimated spend and pauses non-essential AI generation while keeping Mode B PostgreSQL archive search 100% online.
4. **Rate Limiting & Token Caps:** Per-visitor question limits, max prompt length, and max output tokens protect against automated extraction or bot abuse.
5. **Model Swap Without Re-Digitization:** Changing `GEMINI_MODEL_FLASH` or `GEMINI_MODEL_FAST` in env vars takes effect immediately without touching stored OCR or originals.

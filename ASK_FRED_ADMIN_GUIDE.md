# Ask Fred — Archive Administrator Guide

Welcome! This guide explains how to manage Fred G. Pastore's historical archive using the private dashboard at **`/admin/archive`**. No technical background or coding is required.

---

## 1. Signing In

1. Open `https://www.confidenceofthemob.com/admin/archive` (or `http://localhost:3000/admin/archive` during local testing).
2. Enter your administrator email and password.
3. Your session stays active securely in your browser. Click **Sign Out** in the top-right corner when finished on a shared computer.

> **Privacy Reminder:** Everything you upload starts as **Private**. No visitor or AI answer can ever see a document until you explicitly review and click **Approve & Publish**.

---

## 2. Understanding the Dashboard Overview

At the top of `/admin/archive`, you will see live health numbers for the entire archive:

- **Total Documents / Total Pages** — Everything stored safely in the archive.
- **Awaiting Review** — Processed files ready for your eyes.
- **Processing** — Files currently being scanned, read (OCR), or enriched.
- **Failed** — Files that hit an error (you can retry them with one click).
- **Duplicates** — Exact duplicate files detected automatically so you don't pay twice.
- **Published / Private** — How many files are live for public research vs. kept private.
- **Indexed** — Published files synced into the Ask Fred AI search store (Phase 2).
- **Storage & Est. AI Cost** — Current space used and estimated OCR/AI processing spend.

---

## 3. Uploading Historical Documents

You never need to rename files, run OCR manually, or organize folders beforehand.

1. Click the **Upload Documents** tab (or scroll to the upload dropzone).
2. Choose an optional **Document Category** (or leave on *Auto-detect*) and an optional **Collection** (e.g., *Operation Daily Double*).
3. Drag and drop one or many files into the dropzone — or click **Select Files**.
   - **Supported formats:** PDF, JPG/JPEG, PNG, TIFF, TXT, DOCX, Markdown.
   - Multiple files upload in parallel directly to secure private storage with individual progress bars.
4. As soon as each file finishes uploading, the system automatically:
   - Saves an untouched permanent copy of the original file.
   - Checks if an identical file was already uploaded (exact duplicate detection).
   - Extracts text (using native text when available, or Enterprise OCR for scans/photos).
   - Runs a second AI visual check on handwritten or blurry pages and highlights any differences.
   - Suggests a title, date, summary, people, locations, and flags potentially sensitive info (like phone numbers or home addresses).

---

## 4. Reviewing & Approving a Document

1. Click any document in the **Documents** table (filter by **Awaiting Review** to work through your queue quickly).
2. The **Review Workspace** opens with a **side-by-side view**:
   - **Left side:** The original scan/document image (switch between pages using the page buttons) plus the raw OCR text.
   - **Right side:** Editable **Approved Transcription**, **AI Quality Review Discrepancies** (flagged names, dates, amounts, addresses, or illegible text), and **Editable Metadata**.
3. **Checking Discrepancies:**
   - The system never silently changes historical text. If OCR and Gemini Vision disagree on a name, date, or dollar amount, both versions are shown side-by-side so you can choose the accurate reading.
4. **Editing Metadata:**
   - Facts directly extracted from the document are clearly separated from AI suggestions/inferences.
   - Edit the title, date (exact date, month/year, year only, or date range), document type, source classification, people, locations, and summary as needed.
5. **Redacting Sensitive Information (Optional):**
   - Enter any sensitive term or phrase (such as a living person's home address, phone number, or SSN) in the **Redaction** panel and click **Apply Redaction**.
   - Sensitive text is permanently replaced with `[REDACTED]` in the approved transcription, public metadata, and public copies — **while your original private scan stays 100% intact**.
6. **Choosing Pages & Publishing:**
   - Uncheck any page you want to keep private.
   - Choose your action:
     - **Save Draft (Keep Private)** — Saves your edits without publishing.
     - **Approve & Publish** — Makes the approved pages eligible for public search and Ask Fred indexing.
     - **Remove from Public Search** — Immediately reverts a published document back to Private and removes public derivatives.
     - **Reject** — Marks the document rejected (e.g., unreadable or duplicate).
     - **Reprocess** — Re-runs OCR/AI enrichment if you want a fresh pass.

---

## 5. Bulk Actions

In the **Documents** list:
1. Check the boxes next to multiple documents.
2. Use the Bulk Action bar at the top to:
   - **Bulk Approve & Publish** selected documents.
   - **Set Private** to remove multiple documents from public visibility.
   - **Assign Collection** to organize files into a case folder.

---

## 6. Handling Failed or Stuck Jobs

1. Open the **Processing Queue** tab.
2. Any failed job explains what went wrong and how many automatic retries occurred.
3. Click **Retry** on any failed job, or **Cancel** if you no longer want a queued job to run.

---

## 7. Exporting & Backing Up Your Entire Archive

Your archive is always portable and completely yours.
1. Click **Export Full Archive (.zip)** in the top bar of `/admin/archive`.
2. A complete `.zip` bundle downloads containing:
   - Every unmodified original file
   - All raw OCR outputs
   - All human-reviewed transcriptions and metadata JSON files
   - A master `manifest.json` catalog

Store periodic exports on an encrypted offline drive alongside your cloud backups.

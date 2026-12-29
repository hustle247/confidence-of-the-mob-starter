import { getAskFredConfig } from './config.js';
import { listPrivateApprovedBookCorpus } from './db.js';

export const AMAZON_BOOK_URL = 'https://www.amazon.com/dp/B0GSF9DZC7?ref=cotmweb';

const BOOK_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'who', 'when',
  'where', 'why', 'how', 'was', 'were', 'are', 'about', 'into', 'does', 'did',
  'have', 'has', 'had', 'say', 'says', 'tell', 'there', 'their', 'they', 'them',
  'which', 'between', 'can', 'could', 'would', 'should', 'any', 'all', 'been',
  'archive', 'file', 'files', 'document', 'documents', 'record', 'records',
  'mention', 'mentions', 'mentioned', 'reveal', 'details', 'happened', 'occurred',
  'describe', 'disagree', 'compare', 'connect', 'connections', 'exist', 'involve',
  'listed', 'regarding', 'under', 'during', 'over', 'whether', 'much', 'many',
  'page', 'pages', 'book', 'story', 'please', 'find', 'show', 'know', 'more',
  'fred', 'pastore', 'mob', 'confidence',
]);

/**
 * Checks whether a reader's question relates to material covered in private, approved
 * Book Narrative documents (e.g., the full Confidence of the Mob book PDF).
 *
 * Strictly returns ONLY a safe CTA payload (never book text, never private document IDs,
 * never page excerpts) so copyrighted book content is never leaked.
 */
export function detectBookReference(question = '', bookCorpus = []) {
  if (!Array.isArray(bookCorpus) || bookCorpus.length === 0) return null;

  const terms = Array.from(
    new Set(
      String(question || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 4 && !BOOK_STOP_WORDS.has(t))
    )
  );
  if (terms.length === 0) return null;

  let bestHits = [];
  for (const entry of bookCorpus) {
    for (const page of entry.pages || []) {
      const hay = String(page.approved_transcription || page.raw_ocr_text || '').toLowerCase();
      if (!hay) continue;

      const matched = [];
      for (const term of terms) {
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${escaped}\\b`, 'i').test(hay)) {
          matched.push(term);
        }
      }

      if (matched.length > bestHits.length) {
        bestHits = matched;
      }
      if (bestHits.length >= 2) break;
    }
    if (bestHits.length >= 2) break;
  }

  // Require >= 2 distinctive matched terms, OR 1 specific/rare term (>= 6 chars) when question only had 1-2 keywords
  const isStrongMatch =
    bestHits.length >= 2 ||
    (terms.length <= 2 && bestHits.length === 1 && bestHits[0].length >= 6);

  if (!isStrongMatch) return null;

  return {
    mentioned: true,
    bookTitle: 'Confidence of the Mob',
    ctaText: "It's in the book — grab a copy of Confidence of the Mob if you haven't yet.",
    amazonUrl: AMAZON_BOOK_URL,
  };
}

export async function loadPrivateBookCorpus(
  { allowSynthetic = false } = {},
  config = getAskFredConfig()
) {
  return listPrivateApprovedBookCorpus({ allowSynthetic }, config);
}

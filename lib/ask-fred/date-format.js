const MONTH_MAP = {
  january: '01', jan: '01',
  february: '02', feb: '02',
  march: '03', mar: '03',
  april: '04', apr: '04',
  may: '05',
  june: '06', jun: '06',
  july: '07', jul: '07',
  august: '08', aug: '08',
  september: '09', sept: '09', sep: '09',
  october: '10', oct: '10',
  november: '11', nov: '11',
  december: '12', dec: '12',
};

const MONTH_PATTERN =
  'January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec';

function isValidYmd(yyyy, mm, dd) {
  const y = Number(yyyy);
  const m = Number(mm);
  const d = Number(dd);
  if (y < 1850 || y > 2099 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  return true;
}

/**
 * Extracts exact (YYYY-MM-DD), month (YYYY-MM), and year (YYYY) date candidates
 * from document transcription text and filename, preserving order of appearance.
 */
export function extractDateCandidatesFromText(text = '', filename = '') {
  const combined = `${String(text || '').slice(0, 20000)}\n${String(filename || '')}`;
  const exact = [];
  const months = [];
  const years = [];

  const pushUnique = (arr, val) => {
    if (val && !arr.includes(val)) arr.push(val);
  };

  // Collect exact matches with their character index so we preserve document reading order
  const exactHits = [];

  // 1. ISO: YYYY-MM-DD
  for (const m of combined.matchAll(/\b(18\d{2}|19\d{2}|20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g)) {
    if (isValidYmd(m[1], m[2], m[3])) {
      exactHits.push({ idx: m.index ?? 0, iso: `${m[1]}-${m[2]}-${m[3]}` });
    }
  }

  // 2. Telegram / Year Month Day: 1961 APR 13
  const ymdRe = new RegExp(`\\b(18\\d{2}|19\\d{2}|20\\d{2})\\s+(${MONTH_PATTERN})\\.?\\s+(\\d{1,2})\\b`, 'gi');
  for (const m of combined.matchAll(ymdRe)) {
    const mm = MONTH_MAP[m[2].toLowerCase()];
    const dd = String(m[3]).padStart(2, '0');
    if (mm && isValidYmd(m[1], mm, dd)) {
      exactHits.push({ idx: m.index ?? 0, iso: `${m[1]}-${mm}-${dd}` });
    }
  }

  // 3. Month Day, Year: October 30, 1959
  const mdyRe = new RegExp(
    `\\b(${MONTH_PATTERN})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(18\\d{2}|19\\d{2}|20\\d{2})\\b`,
    'gi'
  );
  for (const m of combined.matchAll(mdyRe)) {
    const mm = MONTH_MAP[m[1].toLowerCase()];
    const dd = String(m[2]).padStart(2, '0');
    if (mm && isValidYmd(m[3], mm, dd)) {
      exactHits.push({ idx: m.index ?? 0, iso: `${m[3]}-${mm}-${dd}` });
    }
  }

  // 4. Day Month Year: 13 April 1961
  const dmyRe = new RegExp(
    `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_PATTERN})\\.?,?\\s+(18\\d{2}|19\\d{2}|20\\d{2})\\b`,
    'gi'
  );
  for (const m of combined.matchAll(dmyRe)) {
    const dd = String(m[1]).padStart(2, '0');
    const mm = MONTH_MAP[m[2].toLowerCase()];
    if (mm && isValidYmd(m[3], mm, dd)) {
      exactHits.push({ idx: m.index ?? 0, iso: `${m[3]}-${mm}-${dd}` });
    }
  }

  // 5. US numeric: MM/DD/YYYY or M/D/YY
  for (const m of combined.matchAll(/\b(0?[1-9]|1[0-2])[/-](0?[1-9]|[12]\d|3[01])[/-](18\d{2}|19\d{2}|20\d{2}|\d{2})\b/g)) {
    const mm = String(m[1]).padStart(2, '0');
    const dd = String(m[2]).padStart(2, '0');
    const rawYear = m[3];
    const yyyy = rawYear.length === 2 ? (Number(rawYear) <= 30 ? `20${rawYear}` : `19${rawYear}`) : rawYear;
    if (isValidYmd(yyyy, mm, dd)) {
      exactHits.push({ idx: m.index ?? 0, iso: `${yyyy}-${mm}-${dd}` });
    }
  }

  exactHits.sort((a, b) => a.idx - b.idx);
  for (const hit of exactHits) {
    pushUnique(exact, hit.iso);
    pushUnique(months, hit.iso.slice(0, 7));
    pushUnique(years, hit.iso.slice(0, 4));
  }

  // Month & Year without day: April 1961 or 1961-04
  const myRe = new RegExp(`\\b(${MONTH_PATTERN})\\.?,?\\s+(18\\d{2}|19\\d{2}|20\\d{2})\\b`, 'gi');
  for (const m of combined.matchAll(myRe)) {
    const mm = MONTH_MAP[m[1].toLowerCase()];
    if (mm) {
      pushUnique(months, `${m[2]}-${mm}`);
      pushUnique(years, m[2]);
    }
  }
  for (const m of combined.matchAll(/\b(18\d{2}|19\d{2}|20\d{2})-(0[1-9]|1[0-2])\b/g)) {
    pushUnique(months, `${m[1]}-${m[2]}`);
    pushUnique(years, m[1]);
  }

  // Standalone years (1900-2029)
  for (const m of combined.matchAll(/\b(19\d{2}|20[0-2]\d)\b/g)) {
    pushUnique(years, m[1]);
  }

  return { exact, months, years };
}

function extractYearFromString(val = '') {
  const m = String(val || '').match(/\b(18\d{2}|19\d{2}|20\d{2})\b/);
  return m ? m[1] : null;
}

function extractExactFromString(val = '') {
  const m = String(val || '').match(/\b(18\d{2}|19\d{2}|20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/);
  return m ? m[0] : null;
}

function extractMonthFromString(val = '') {
  const m = String(val || '').match(/\b(18\d{2}|19\d{2}|20\d{2})-(0[1-9]|1[0-2])\b/);
  return m ? m[0] : null;
}

/**
 * Formats or auto-fills the Historical Date input when the admin changes the
 * Date Precision dropdown, using existing known dates and document text so the
 * admin doesn't have to manually search the scan for the full date.
 */
export function formatHistoricalDateForPrecision({
  precision,
  currentValue = '',
  docDateStart = null,
  docDateEnd = null,
  bestKnownExact = null,
  bestKnownMonth = null,
  bestKnownYear = null,
  text = '',
  filename = '',
}) {
  const trimmed = String(currentValue || '').trim();
  const currentExact = extractExactFromString(trimmed);
  const currentMonth = extractMonthFromString(trimmed);
  const currentYear = extractYearFromString(trimmed);

  // Detect whether docDateStart is a real exact date vs a Jan 1 placeholder for a year/month range
  const isSyntheticYearRange =
    docDateStart &&
    docDateEnd &&
    docDateStart.endsWith('-01-01') &&
    docDateEnd.endsWith('-12-31');
  const isSyntheticMonthRange =
    docDateStart &&
    docDateEnd &&
    docDateStart.endsWith('-01') &&
    docDateStart.slice(0, 7) === docDateEnd.slice(0, 7) &&
    docDateStart !== docDateEnd;

  const trustedStartExact =
    docDateStart && !isSyntheticYearRange && !isSyntheticMonthRange
      ? extractExactFromString(docDateStart)
      : null;

  const candidates = extractDateCandidatesFromText(text, filename);

  const pickExact = () => {
    if (currentExact) return { value: currentExact, source: 'current' };
    if (bestKnownExact && (!currentYear || bestKnownExact.startsWith(currentYear))) {
      return { value: bestKnownExact, source: 'remembered' };
    }
    if (trustedStartExact && (!currentYear || trustedStartExact.startsWith(currentYear))) {
      return { value: trustedStartExact, source: 'metadata' };
    }
    if (currentYear) {
      const sameYear = candidates.exact.find((d) => d.startsWith(currentYear));
      if (sameYear) return { value: sameYear, source: 'document' };
    }
    if (candidates.exact.length > 0) {
      return { value: candidates.exact[0], source: 'document' };
    }
    if (bestKnownExact) return { value: bestKnownExact, source: 'remembered' };
    if (trustedStartExact) return { value: trustedStartExact, source: 'metadata' };
    return { value: trimmed, source: 'unchanged' };
  };

  const pickMonth = () => {
    if (currentMonth) return { value: currentMonth, source: 'current' };
    if (bestKnownExact && (!currentYear || bestKnownExact.startsWith(currentYear))) {
      return { value: bestKnownExact.slice(0, 7), source: 'remembered' };
    }
    if (bestKnownMonth && (!currentYear || bestKnownMonth.startsWith(currentYear))) {
      return { value: bestKnownMonth, source: 'remembered' };
    }
    if (docDateStart && !isSyntheticYearRange && (!currentYear || docDateStart.startsWith(currentYear))) {
      const m = extractMonthFromString(docDateStart);
      if (m) return { value: m, source: 'metadata' };
    }
    if (currentYear) {
      const sameYear = candidates.months.find((d) => d.startsWith(currentYear));
      if (sameYear) return { value: sameYear, source: 'document' };
    }
    if (candidates.months.length > 0) {
      return { value: candidates.months[0], source: 'document' };
    }
    return { value: trimmed, source: 'unchanged' };
  };

  const pickYear = () => {
    const y =
      currentYear ||
      (bestKnownExact ? bestKnownExact.slice(0, 4) : null) ||
      (bestKnownMonth ? bestKnownMonth.slice(0, 4) : null) ||
      bestKnownYear ||
      extractYearFromString(docDateStart) ||
      candidates.years[0] ||
      null;
    return y ? { value: y, source: y === currentYear ? 'current' : 'document' } : { value: trimmed, source: 'unchanged' };
  };

  switch (precision) {
    case 'exact':
      return pickExact();
    case 'month':
      return pickMonth();
    case 'year':
      return pickYear();
    case 'decade': {
      const { value: y } = pickYear();
      const yr = extractYearFromString(y);
      if (yr) {
        return { value: `${Math.floor(Number(yr) / 10) * 10}s`, source: 'formatted' };
      }
      return { value: trimmed, source: 'unchanged' };
    }
    case 'range': {
      if (/^\d{4}\s*[–-]\s*\d{4}$/.test(trimmed)) {
        return { value: trimmed, source: 'current' };
      }
      const startY = extractYearFromString(docDateStart);
      const endY = extractYearFromString(docDateEnd);
      if (startY && endY && startY !== endY) {
        return { value: `${startY}–${endY}`, source: 'metadata' };
      }
      if (candidates.years.length >= 2) {
        const sorted = [...candidates.years].map(Number).sort((a, b) => a - b);
        if (sorted[0] !== sorted[sorted.length - 1]) {
          return { value: `${sorted[0]}–${sorted[sorted.length - 1]}`, source: 'document' };
        }
      }
      return { value: trimmed, source: 'unchanged' };
    }
    case 'estimated': {
      const cleaned = trimmed.replace(/^(c\.|ca\.|circa)\s*/i, '').trim();
      const base = cleaned || pickYear().value;
      return base ? { value: `c. ${base}`, source: 'formatted' } : { value: '', source: 'unchanged' };
    }
    case 'unknown':
      return { value: '', source: 'cleared' };
    default:
      return { value: trimmed, source: 'unchanged' };
  }
}

export function getHistoricalDateFieldMeta(precision) {
  switch (precision) {
    case 'exact':
      return { label: 'Historical Date (YYYY-MM-DD)', placeholder: 'YYYY-MM-DD (e.g. 1961-04-13)' };
    case 'month':
      return { label: 'Historical Date (YYYY-MM)', placeholder: 'YYYY-MM (e.g. 1961-04)' };
    case 'year':
      return { label: 'Historical Date (YYYY)', placeholder: 'YYYY (e.g. 1961)' };
    case 'decade':
      return { label: 'Historical Date (Decade)', placeholder: 'e.g. 1960s' };
    case 'range':
      return { label: 'Historical Date (Range)', placeholder: 'e.g. 1958–1961' };
    case 'estimated':
      return { label: 'Historical Date (Estimated)', placeholder: 'e.g. c. 1961' };
    case 'unknown':
      return { label: 'Historical Date (Unknown)', placeholder: 'Leave blank if unknown' };
    default:
      return { label: 'Historical Date', placeholder: 'YYYY-MM-DD (e.g. 1961-04-13)' };
  }
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Applies redaction rules to text without mutating raw OCR or original files.
 * Each rule: { term: string, reason?: string, replacement?: string }
 */
export function applyRedactionsToText(text, rules = []) {
  let output = String(text || '');
  const applied = [];

  for (const rule of rules) {
    const term = String(rule?.term || '').trim();
    if (!term) continue;
    const replacement = rule.replacement || '[REDACTED]';
    const regex = new RegExp(escapeRegExp(term), 'gi');
    let matchCount = 0;
    output = output.replace(regex, () => {
      matchCount += 1;
      return replacement;
    });
    if (matchCount > 0) {
      applied.push({
        term_length: term.length,
        reason: rule.reason || 'Sensitive information redacted by administrator',
        replacement,
        match_count: matchCount,
        applied_at: new Date().toISOString(),
      });
    }
  }

  return { text: output, applied };
}

/**
 * Recursively redacts sensitive strings inside approved metadata objects
 * so redacted facts cannot leak through metadata fields or search indexes.
 */
export function applyRedactionsToMetadata(metadata, rules = []) {
  if (!metadata || typeof metadata !== 'object') return metadata;
  if (Array.isArray(metadata)) {
    return metadata.map((item) => applyRedactionsToMetadata(item, rules));
  }
  const clone = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (typeof value === 'string') {
      clone[key] = applyRedactionsToText(value, rules).text;
    } else if (Array.isArray(value)) {
      clone[key] = value.map((item) =>
        typeof item === 'string'
          ? applyRedactionsToText(item, rules).text
          : applyRedactionsToMetadata(item, rules)
      );
    } else if (value && typeof value === 'object') {
      clone[key] = applyRedactionsToMetadata(value, rules);
    } else {
      clone[key] = value;
    }
  }
  return clone;
}

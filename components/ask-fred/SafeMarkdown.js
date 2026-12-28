/**
 * Safe, zero-HTML-injection React Markdown renderer for Ask Fred archival responses.
 * Renders headings (###), bold (**), italic (*), inline code (`), bullet/numbered lists,
 * blockquotes, and paragraphs as pure React elements (React escapes all text automatically,
 * so embedded HTML/scripts in historical documents or AI outputs can never execute).
 */

function renderInline(text, keyPrefix = 'in') {
  const str = String(text || '');
  // Match **bold**, *italic*, or `code` without overlapping
  const tokenRx = /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g;
  const parts = str.split(tokenRx);
  return parts.map((part, i) => {
    const key = `${keyPrefix}-${i}`;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={key} className="font-semibold text-paper">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={key} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={key} className="px-1 py-0.5 rounded bg-ink-2 border border-rule font-mono text-[0.85em] text-paper">
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

export default function SafeMarkdown({ content = '', className = '' }) {
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^[-*_]{3,}$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="border-rule my-3" />);
      i += 1;
      continue;
    }

    // Headings (#, ##, ###, ####)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2].replace(/\s+#+$/, '');
      const sizeClass =
        level === 1
          ? 'text-lg font-display font-bold text-paper mt-4 mb-1.5'
          : level === 2
          ? 'text-base font-display font-bold text-paper mt-3.5 mb-1.5'
          : 'text-[0.95rem] font-display font-bold text-paper-dim mt-3 mb-1';
      blocks.push(
        <h4 key={`h-${i}`} className={sizeClass}>
          {renderInline(headingText, `h-${i}`)}
        </h4>
      );
      i += 1;
      continue;
    }

    // Blockquote (> ...)
    if (trimmed.startsWith('> ')) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(lines[i].trim().slice(2));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className="border-l-2 border-stamp/70 pl-3.5 py-0.5 my-2.5 text-paper-dim italic"
        >
          {renderInline(quoteLines.join(' '), `bq-${i}`)}
        </blockquote>
      );
      continue;
    }

    // Unordered list (- or *)
    if (/^[-*•]\s+/.test(trimmed)) {
      const items = [];
      const startIdx = i;
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${startIdx}`} className="list-disc pl-5 space-y-1.5 my-2">
          {items.map((item, idx) => (
            <li key={`li-${startIdx}-${idx}`} className="leading-[1.65]">
              {renderInline(item, `li-${startIdx}-${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list (1. 2. ...)
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      const startIdx = i;
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${startIdx}`} className="list-decimal pl-5 space-y-1.5 my-2">
          {items.map((item, idx) => (
            <li key={`oli-${startIdx}-${idx}`} className="leading-[1.65]">
              {renderInline(item, `oli-${startIdx}-${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Regular paragraph (merge consecutive plain lines)
    const paraLines = [];
    const startIdx = i;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,4}\s+|[-*•]\s+|\d+\.\s+|>\s|[-*_]{3,}$)/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`p-${startIdx}`} className="leading-[1.7] my-2 first:mt-0 last:mb-0">
        {renderInline(paraLines.join(' '), `p-${startIdx}`)}
      </p>
    );
  }

  return <div className={className}>{blocks}</div>;
}

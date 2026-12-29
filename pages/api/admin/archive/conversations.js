import { requireAdmin } from '../../../../lib/ask-fred/auth.js';
import { listRecentResearchLogs } from '../../../../lib/ask-fred/db.js';

function csvCell(value) {
  let str = String(value ?? '');
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildLogsCsv(logs = []) {
  const headers = [
    'Timestamp',
    'Mode',
    'Source',
    'Status',
    'User Name',
    'User Email',
    'Reason',
    'Prompt / Search Query',
    'Answer / Result Summary',
    'Result Count',
    'Citations / Top Matches',
    'Model',
    'Latency (ms)',
    'Est Cost (USD)',
    'Feedback',
  ];

  const rows = [headers.map(csvCell).join(',')];

  for (const entry of logs) {
    const modeLabel =
      entry.entry_type === 'mode_b_search'
        ? 'Mode B · Search the Box'
        : entry.entry_type === 'preset'
        ? 'Preset'
        : 'Mode A · Ask Fred';
    const statusLabel =
      entry.entry_type === 'mode_b_search'
        ? entry.result_count === 0
          ? 'Zero Results'
          : 'Matches Found'
        : entry.insufficient_evidence
        ? 'Insufficient Evidence'
        : 'Answered';
    const citationsText = (entry.citations || [])
      .map((c) => `${c.document_title}${c.page_number ? ` (p.${c.page_number})` : ''}`)
      .join(' | ');
    const feedbackText = (entry.feedback || [])
      .map((f) => `${f.rating}${f.comment ? `: ${f.comment}` : ''}`)
      .join(' | ');

    rows.push(
      [
        entry.created_at || '',
        modeLabel,
        entry.source || '',
        statusLabel,
        entry.user_name || '',
        entry.user_email || '',
        entry.interest_reason || '',
        entry.question || '',
        entry.answer || '',
        entry.result_count != null ? entry.result_count : '',
        citationsText,
        entry.model_used || '',
        entry.latency_ms != null ? entry.latency_ms : '',
        entry.estimated_cost_usd != null ? Number(entry.estimated_cost_usd).toFixed(6) : '0',
        feedbackText,
      ]
        .map(csvCell)
        .join(',')
    );
  }

  return rows.join('\r\n');
}

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const format = String(req.query.format || 'json').toLowerCase();
    const limit = Math.min(
      Math.max(Number(req.query.limit) || (format === 'csv' ? 500 : 75), 1),
      1000
    );
    const search = String(req.query.q || '').trim();
    const onlyInsufficient = req.query.insufficient === 'true';
    const mode = ['all', 'ask_fred', 'search_box', 'preset'].includes(String(req.query.mode || 'all'))
      ? String(req.query.mode || 'all')
      : 'all';

    const data = await listRecentResearchLogs({ limit, search, onlyInsufficient, mode });

    if (format === 'csv') {
      const csv = buildLogsCsv(data.logs || []);
      const stamp = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="ask-fred-logs-${stamp}.csv"`);
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).send(csv);
    }

    return res.status(200).json(data);
  } catch (err) {
    console.error('[Admin Conversations Log Error]', err);
    return res.status(500).json({ error: 'Failed to load Ask Fred question logs.' });
  }
}

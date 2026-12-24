#!/usr/bin/env node
/**
 * Standalone Durable Background Worker for Google Cloud Run Jobs (or local CLI).
 *
 * Usage:
 *   node workers/process-archive-job.js --job-id=<UUID>
 *   node workers/process-archive-job.js --drain-queued
 *
 * Designed to process heavy multi-page PDFs (up to 500 pages) outside Vercel
 * serverless timeouts while sharing the exact same pipeline code.
 */
import { getAskFredConfig } from '../lib/ask-fred/config.js';
import { listProcessingJobs } from '../lib/ask-fred/db.js';
import { executeProcessingJob } from '../lib/ask-fred/pipeline.js';

async function main() {
  const args = process.argv.slice(2);
  const jobIdArg = args.find((a) => a.startsWith('--job-id='));
  const drainQueued = args.includes('--drain-queued');
  const config = getAskFredConfig();
  const workerId = process.env.CLOUD_RUN_EXECUTION || `cli-worker-${process.pid}`;

  if (jobIdArg) {
    const jobId = jobIdArg.split('=')[1];
    console.log(`[Ask Fred Worker] Executing job ${jobId} as ${workerId}...`);
    const result = await executeProcessingJob(jobId, { workerId, config });
    console.log('[Ask Fred Worker] Result:', JSON.stringify({ ok: result.ok, duplicate: result.duplicate }));
    process.exit(result.ok === false ? 1 : 0);
  }

  if (drainQueued) {
    const jobs = await listProcessingJobs(100, config);
    const now = Date.now();
    const runnable = jobs.filter((j) => {
      if (j.job_type === 'index_sync' || j.job_type === 'index_remove') return false;
      if (j.status === 'queued') return true;
      if (
        j.status === 'failed' &&
        (j.attempt_count || 0) < (j.max_attempts || 3) &&
        j.next_retry_at &&
        new Date(j.next_retry_at).getTime() <= now
      ) {
        return true;
      }
      return false;
    });

    console.log(`[Ask Fred Worker] Found ${runnable.length} runnable job(s).`);
    for (const job of runnable) {
      await executeProcessingJob(job.id, { workerId, config });
    }
    process.exit(0);
  }

  console.log('Usage: node workers/process-archive-job.js --job-id=<UUID> | --drain-queued');
  process.exit(1);
}

main().catch((err) => {
  console.error('[Ask Fred Worker] Fatal error:', err);
  process.exit(1);
});

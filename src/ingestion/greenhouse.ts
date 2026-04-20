import { config } from '../config/index.js';
import { createLogger } from '../utils/logger.js';
import { withRetry } from '../utils/retry.js';
import type { RawJobListing, IngestionResult } from './types.js';

const logger = createLogger('ingestion:greenhouse');

/**
 * Greenhouse ATS API adapter.
 * Greenhouse provides a public job board API.
 * Endpoint: https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs
 */

interface GreenhouseJob {
  id: number;
  internal_job_id: number;
  title: string;
  absolute_url: string;
  updated_at: string;
  requisition_id: string | null;
  location: {
    name: string;
  };
  metadata: Array<{
    id: number;
    name: string;
    value: string | string[] | null;
    value_type: string;
  }> | null;
  departments: Array<{ id: number; name: string }>;
  offices: Array<{ id: number; name: string; location: string }>;
  content?: string; // HTML description (only with content=true)
}

interface GreenhouseResponse {
  jobs: GreenhouseJob[];
  meta: {
    total: number;
  };
}

async function fetchGreenhouseBoard(boardToken: string): Promise<GreenhouseJob[]> {
  const url = `https://boards-api.greenhouse.io/v1/boards/${boardToken}/jobs?content=true`;

  const response = await fetch(url, {
    headers: { 'Accept': 'application/json' },
  });

  if (!response.ok) {
    if (response.status === 404) {
      logger.warn(`Greenhouse board not found: ${boardToken}`);
      return [];
    }
    throw new Error(`Greenhouse API error ${response.status} for ${boardToken}`);
  }

  const data = (await response.json()) as GreenhouseResponse;
  return data.jobs || [];
}

function isFresh(dateStr: string): boolean {
  const date = new Date(dateStr);
  const now = Date.now();
  const freshnessMs = config.jobFreshnessHours * 60 * 60 * 1000;
  const cutoff = now - freshnessMs;
  return date.getTime() >= cutoff;
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseGreenhouseJob(job: GreenhouseJob, boardToken: string): RawJobListing {
  const location = job.location?.name || '';
  const isRemote = /remote/i.test(location);
  const companyName = boardToken.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  // Extract seniority from title
  let seniorityLevel: string | undefined;
  if (/\bsenior\b|\bsr\b/i.test(job.title)) seniorityLevel = 'Senior';
  else if (/\bjunior\b|\bjr\b/i.test(job.title)) seniorityLevel = 'Junior';
  else if (/\blead\b|\bprincipal\b/i.test(job.title)) seniorityLevel = 'Lead';
  else if (/\bstaff\b/i.test(job.title)) seniorityLevel = 'Staff';
  else if (/\bmanager\b|\bdirector\b/i.test(job.title)) seniorityLevel = 'Management';
  else if (/\bintern\b/i.test(job.title)) seniorityLevel = 'Intern';

  return {
    externalId: String(job.id),
    source: 'greenhouse',
    sourceUrl: job.absolute_url,
    title: job.title,
    companyName,
    location,
    remoteStatus: isRemote ? 'remote' : undefined,
    seniorityLevel,
    descriptionHtml: job.content,
    descriptionText: job.content ? stripHtml(job.content) : undefined,
    applyUrl: job.absolute_url,
    applyType: 'ats_form',
    postedAt: new Date(job.updated_at),
    discoveredAt: new Date(),
    metadata: {
      departments: job.departments?.map((d) => d.name),
      offices: job.offices?.map((o) => o.name),
      requisitionId: job.requisition_id,
    },
  };
}

export async function fetchGreenhouseJobs(): Promise<IngestionResult> {
  const startTime = Date.now();
  const allJobs: RawJobListing[] = [];
  const errors: Array<{ message: string; details?: unknown }> = [];

  if (config.greenhouseBoardTokens.length === 0) {
    logger.info('No Greenhouse board tokens configured, skipping');
    return { source: 'greenhouse', jobs: [], errors: [], durationMs: 0 };
  }

  logger.info(`Fetching from ${config.greenhouseBoardTokens.length} Greenhouse boards`);

  for (const token of config.greenhouseBoardTokens) {
    try {
      const jobs = await withRetry(
        () => fetchGreenhouseBoard(token),
        `Greenhouse: ${token}`,
        { maxRetries: 2, baseDelayMs: 1000 },
      );

      // Filter to configured freshness
      const recentJobs = jobs.filter((j) => isFresh(j.updated_at));

      logger.info(`Greenhouse/${token}: ${jobs.length} total, ${recentJobs.length} within ${config.jobFreshnessHours}h`);

      for (const job of recentJobs) {
        allJobs.push(parseGreenhouseJob(job, token));
      }

      await new Promise((r) => setTimeout(r, 300));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push({ message: `Greenhouse fetch failed for ${token}`, details: message });
      logger.warn(`Greenhouse fetch failed for ${token}`, { error: message });
    }
  }

  logger.info(`Greenhouse completed: ${allJobs.length} jobs, ${errors.length} errors`);

  return {
    source: 'greenhouse',
    jobs: allJobs,
    errors,
    durationMs: Date.now() - startTime,
  };
}

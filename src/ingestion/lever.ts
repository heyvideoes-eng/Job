import { config } from '../config/index.js';
import { createLogger } from '../utils/logger.js';
import { withRetry } from '../utils/retry.js';
import type { RawJobListing, IngestionResult } from './types.js';

const logger = createLogger('ingestion:lever');

/**
 * Lever ATS API adapter.
 * Lever provides a public board API that requires no authentication.
 * Endpoint: https://api.lever.co/v0/postings/{company}
 */

interface LeverPosting {
  id: string;
  text: string; // Job title
  hostedUrl: string;
  applyUrl: string;
  createdAt: number; // Unix timestamp ms
  categories: {
    commitment?: string; // Full-time, Part-time
    department?: string;
    location?: string;
    team?: string;
  };
  descriptionPlain?: string;
  description?: string; // HTML
  lists?: Array<{
    text: string;
    content: string;
  }>;
  additional?: string;
  additionalPlain?: string;
}

async function fetchLeverPostings(companySlug: string): Promise<LeverPosting[]> {
  const url = `https://api.lever.co/v0/postings/${companySlug}?mode=json`;

  const response = await fetch(url, {
    headers: { 'Accept': 'application/json' },
  });

  if (!response.ok) {
    if (response.status === 404) {
      logger.warn(`Lever board not found for: ${companySlug}`);
      return [];
    }
    throw new Error(`Lever API error ${response.status} for ${companySlug}`);
  }

  return response.json() as Promise<LeverPosting[]>;
}

function isFresh(timestamp: number): boolean {
  const now = Date.now();
  const freshnessMs = config.jobFreshnessHours * 60 * 60 * 1000;
  const cutoff = now - freshnessMs;
  return timestamp >= cutoff;
}

function parseLeverPosting(posting: LeverPosting, companySlug: string): RawJobListing {
  const location = posting.categories?.location || '';
  const isRemote = /remote/i.test(location);

  return {
    externalId: posting.id,
    source: 'lever',
    sourceUrl: posting.hostedUrl,
    title: posting.text,
    companyName: companySlug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    location: location,
    remoteStatus: isRemote ? 'remote' : undefined,
    employmentType: posting.categories?.commitment,
    descriptionHtml: posting.description,
    descriptionText: posting.descriptionPlain,
    applyUrl: posting.applyUrl || posting.hostedUrl,
    applyType: 'ats_form',
    postedAt: new Date(posting.createdAt),
    discoveredAt: new Date(),
    metadata: {
      department: posting.categories?.department,
      team: posting.categories?.team,
    },
  };
}

export async function fetchLeverJobs(): Promise<IngestionResult> {
  const startTime = Date.now();
  const allJobs: RawJobListing[] = [];
  const errors: Array<{ message: string; details?: unknown }> = [];

  if (config.leverCompanySlugs.length === 0) {
    logger.info('No Lever company slugs configured, skipping');
    return { source: 'lever', jobs: [], errors: [], durationMs: 0 };
  }

  logger.info(`Fetching from ${config.leverCompanySlugs.length} Lever boards`);

  for (const slug of config.leverCompanySlugs) {
    try {
      const postings = await withRetry(
        () => fetchLeverPostings(slug),
        `Lever: ${slug}`,
        { maxRetries: 2, baseDelayMs: 1000 },
      );

      // Filter to configured freshness
      const recentPostings = postings.filter((p) => isFresh(p.createdAt));

      logger.info(`Lever/${slug}: ${postings.length} total, ${recentPostings.length} within ${config.jobFreshnessHours}h`);

      for (const posting of recentPostings) {
        allJobs.push(parseLeverPosting(posting, slug));
      }

      // Be polite
      await new Promise((r) => setTimeout(r, 300));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push({ message: `Lever fetch failed for ${slug}`, details: message });
      logger.warn(`Lever fetch failed for ${slug}`, { error: message });
    }
  }

  logger.info(`Lever completed: ${allJobs.length} jobs, ${errors.length} errors`);

  return {
    source: 'lever',
    jobs: allJobs,
    errors,
    durationMs: Date.now() - startTime,
  };
}

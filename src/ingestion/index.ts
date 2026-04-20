import { createLogger } from '../utils/logger.js';
import { fetchGoogleCseJobs } from './google-search.js';
import { fetchLeverJobs } from './lever.js';
import { fetchGreenhouseJobs } from './greenhouse.js';
import { fetchEmailAlertJobs } from './email-alerts.js';
import type { RawJobListing, IngestionResult } from './types.js';

const logger = createLogger('ingestion');

export interface AggregatedIngestionResult {
  allJobs: RawJobListing[];
  sourceResults: IngestionResult[];
  totalScanned: number;
  totalErrors: number;
  durationMs: number;
}

/**
 * Orchestrate all ingestion sources in parallel.
 * Each source runs independently; failures in one source don't block others.
 */
export async function runIngestion(
  titles: string[],
  locations: string[],
): Promise<AggregatedIngestionResult> {
  const startTime = Date.now();

  logger.info('Starting parallel ingestion from all sources', {
    titles,
    locations,
    sources: ['google_cse', 'lever', 'greenhouse', 'email_alerts'],
  });

  const sourcePromises: Promise<IngestionResult>[] = [
    fetchGoogleCseJobs(titles, locations).catch((err) => ({
      source: 'google_cse',
      jobs: [],
      errors: [{ message: 'Google CSE failed', details: String(err) }],
      durationMs: 0,
    })),
    fetchLeverJobs().catch((err) => ({
      source: 'lever',
      jobs: [],
      errors: [{ message: 'Lever failed', details: String(err) }],
      durationMs: 0,
    })),
    fetchGreenhouseJobs().catch((err) => ({
      source: 'greenhouse',
      jobs: [],
      errors: [{ message: 'Greenhouse failed', details: String(err) }],
      durationMs: 0,
    })),
    fetchEmailAlertJobs().catch((err) => ({
      source: 'email_alerts',
      jobs: [],
      errors: [{ message: 'Email alerts failed', details: String(err) }],
      durationMs: 0,
    })),
  ];

  const sourceResults = await Promise.all(sourcePromises);

  // Aggregate
  const allJobs = sourceResults.flatMap((r) => r.jobs);
  const totalErrors = sourceResults.reduce((sum, r) => sum + r.errors.length, 0);

  // Log summary
  for (const result of sourceResults) {
    logger.info(`Source ${result.source}: ${result.jobs.length} jobs, ${result.errors.length} errors, ${result.durationMs}ms`);
  }

  logger.info(`Ingestion complete: ${allJobs.length} total jobs from ${sourceResults.length} sources in ${Date.now() - startTime}ms`);

  return {
    allJobs,
    sourceResults,
    totalScanned: allJobs.length,
    totalErrors,
    durationMs: Date.now() - startTime,
  };
}

export type { RawJobListing, IngestionResult };

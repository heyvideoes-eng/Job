import { config } from '../config/index.js';
import { createLogger } from '../utils/logger.js';
import { withRetry } from '../utils/retry.js';
import type { RawJobListing, IngestionResult } from './types.js';

const logger = createLogger('ingestion:google-cse');

/**
 * Google Custom Search Engine adapter.
 * Uses site:linkedin.com/jobs to find LinkedIn job listings compliantly.
 * Also searches other job sites.
 */

interface GoogleSearchResult {
  title: string;
  link: string;
  snippet: string;
  pagemap?: {
    metatags?: Array<Record<string, string>>;
    listitem?: Array<Record<string, string>>;
  };
}

interface GoogleSearchResponse {
  searchInformation: {
    totalResults: string;
    formattedTotalResults: string;
    searchTime: number;
  };
  items?: GoogleSearchResult[];
}

function buildSearchQueries(titles: string[], locations: string[]): string[] {
  const queries: string[] = [];
  
  // Use "India" as fallback if no location specified
  const searchLocations = locations.length > 0 ? locations : ['India'];

  for (const title of titles.slice(0, 3)) {
    // Optimized for India (Both global and local domains)
    queries.push(`site:linkedin.com/jobs "${title}" India`);
    queries.push(`site:in.linkedin.com "${title}" jobs`);
    queries.push(`site:naukri.com "${title}" ${title}`);
    queries.push(`site:instahyre.com "${title}"`);
    queries.push(`site:hirist.com "${title}"`);

    for (const location of searchLocations.slice(0, 2)) {
      if (location.toLowerCase() !== 'remote') {
        queries.push(`site:linkedin.com/jobs "${title}" "${location}"`);
        queries.push(`site:naukri.com "${title}" "${location}"`);
      }
    }
  }

  return [...new Set(queries)];
}

async function executeSearch(query: string, startIndex: number = 1): Promise<GoogleSearchResult[]> {
  if (!config.googleCseApiKey || !config.googleCseEngineId) {
    logger.warn('Google CSE not configured, skipping');
    return [];
  }

  const url = new URL('https://www.googleapis.com/customsearch/v1');
  url.searchParams.set('key', config.googleCseApiKey);
  url.searchParams.set('cx', config.googleCseEngineId);
  url.searchParams.set('q', query);
  url.searchParams.set('start', String(startIndex));
  url.searchParams.set('num', '10');
  url.searchParams.set('dateRestrict', 'd1'); // Last 24 hours
  url.searchParams.set('sort', 'date');

  const response = await fetch(url.toString());

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Google CSE API error ${response.status}: ${text}`);
  }

  const data = (await response.json()) as GoogleSearchResponse;
  return data.items || [];
}

function parseLinkedInResult(result: GoogleSearchResult): RawJobListing | null {
  const { title, link, snippet } = result;

  // Extract job title and company from search title
  // Format: "Job Title - Company Name | LinkedIn"
  const titleMatch = title.match(/^(.+?)\s*[-–]\s*(.+?)\s*\|?\s*LinkedIn/i);
  if (!titleMatch) {
    // Try alternate format: "Company Name hiring Job Title in Location"
    const altMatch = title.match(/^(.+?)\s+hiring\s+(.+?)\s+in\s+(.+)/i);
    if (altMatch) {
      return {
        externalId: link,
        source: 'google_cse',
        sourceUrl: link,
        title: altMatch[2].trim(),
        companyName: altMatch[1].trim(),
        location: altMatch[3].replace(/\s*\|.*/, '').trim(),
        descriptionText: snippet,
        applyUrl: link,
        applyType: 'direct_link',
        discoveredAt: new Date(),
      };
    }

    // Fallback: use raw title
    return {
      externalId: link,
      source: 'google_cse',
      sourceUrl: link,
      title: title.replace(/\s*\|?\s*(LinkedIn|Naukri|Hirist|Instahyre)\s*$/, '').trim(),
      companyName: 'See Description',
      descriptionText: snippet,
      location: 'India',
      applyUrl: link,
      applyType: 'direct_link',
      discoveredAt: new Date(),
    };
  }

  // Extract location from snippet
  const locationMatch = snippet.match(/(?:in|📍|Location:)\s*([^.·\n]+)/i);

  // Detect remote status
  const isRemote = /remote|work from home|wfh/i.test(`${title} ${snippet}`);

  return {
    externalId: link,
    source: 'google_cse',
    sourceUrl: link,
    title: titleMatch[1].trim(),
    companyName: titleMatch[2].trim(),
    location: locationMatch?.[1]?.trim(),
    remoteStatus: isRemote ? 'remote' : undefined,
    descriptionText: snippet,
    applyUrl: link,
    applyType: 'direct_link',
    discoveredAt: new Date(),
  };
}

function parseLeverResult(result: GoogleSearchResult): RawJobListing | null {
  const { title, link, snippet } = result;

  // Lever URLs: https://jobs.lever.co/company/job-id
  const leverMatch = link.match(/jobs\.lever\.co\/([^/]+)/);
  const company = leverMatch?.[1]?.replace(/-/g, ' ') || 'Unknown';

  // Title format: "Company - Job Title"
  const cleanTitle = title
    .replace(new RegExp(`^${company}\\s*[-–]\\s*`, 'i'), '')
    .replace(/\s*[-–]\s*Lever\s*$/, '')
    .trim();

  return {
    externalId: link,
    source: 'google_cse',
    sourceUrl: link,
    title: cleanTitle || title,
    companyName: company.charAt(0).toUpperCase() + company.slice(1),
    descriptionText: snippet,
    applyUrl: link,
    applyType: 'ats_form',
    discoveredAt: new Date(),
  };
}

function parseGreenhouseResult(result: GoogleSearchResult): RawJobListing | null {
  const { title, link, snippet } = result;

  // Greenhouse URLs: https://boards.greenhouse.io/company/jobs/id
  const ghMatch = link.match(/boards\.greenhouse\.io\/([^/]+)/);
  const company = ghMatch?.[1]?.replace(/-/g, ' ') || 'Unknown';

  return {
    externalId: link,
    source: 'google_cse',
    sourceUrl: link,
    title: title.replace(/\s*[-–]\s*Greenhouse\s*$/, '').trim(),
    companyName: company.charAt(0).toUpperCase() + company.slice(1),
    descriptionText: snippet,
    applyUrl: link,
    applyType: 'ats_form',
    discoveredAt: new Date(),
  };
}

export async function fetchGoogleCseJobs(
  titles: string[],
  locations: string[],
): Promise<IngestionResult> {
  const startTime = Date.now();
  const jobs: RawJobListing[] = [];
  const errors: Array<{ message: string; details?: unknown }> = [];
  const seenUrls = new Set<string>();

  const queries = buildSearchQueries(titles, locations);
  logger.info(`Executing ${queries.length} Google CSE queries`);

  for (const query of queries) {
    try {
      const results = await withRetry(
        () => executeSearch(query),
        `CSE: ${query.substring(0, 50)}`,
        { maxRetries: 2, baseDelayMs: 2000 },
      );

      for (const result of results) {
        if (seenUrls.has(result.link)) continue;
        seenUrls.add(result.link);

        let job: RawJobListing | null = null;

        if (result.link.includes('linkedin.com')) {
          job = parseLinkedInResult(result);
        } else if (result.link.includes('lever.co')) {
          job = parseLeverResult(result);
        } else if (result.link.includes('greenhouse.io')) {
          job = parseGreenhouseResult(result);
        } else {
          // Generic parser for other Indian portals
          job = parseLinkedInResult(result); // Reuse generic logic
        }

        if (job) {
          jobs.push(job);
        }
      }

      // Rate limit: 100 queries/day for free tier, pace accordingly
      await new Promise((r) => setTimeout(r, 500));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push({ message: `Query failed: ${query}`, details: message });
      logger.warn(`Query failed: ${query}`, { error: message });
    }
  }

  logger.info(`Google CSE completed: ${jobs.length} jobs found, ${errors.length} errors`);

  return {
    source: 'google_cse',
    jobs,
    errors,
    durationMs: Date.now() - startTime,
  };
}

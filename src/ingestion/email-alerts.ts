import { createLogger } from '../utils/logger.js';
import type { RawJobListing, IngestionResult } from './types.js';

const logger = createLogger('ingestion:email-alerts');

/**
 * LinkedIn Email Alerts Parser.
 *
 * This adapter parses LinkedIn job alert emails received via Gmail.
 * It uses the Gmail API to read recent emails from LinkedIn
 * and extracts job listings from the email body.
 *
 * Prerequisites:
 * 1. Set up a LinkedIn Job Alert for your target roles
 * 2. Configure Gmail API access (OAuth2)
 * 3. Set GMAIL_* environment variables
 *
 * This is the most compliance-safe way to get LinkedIn job data:
 * LinkedIn sends YOU the email; you're just reading YOUR own inbox.
 */

interface EmailMessage {
  id: string;
  subject: string;
  from: string;
  date: string;
  body: string;
}

interface ParsedEmailJob {
  title: string;
  company: string;
  location?: string;
  url?: string;
}

/**
 * Fetch recent LinkedIn alert emails from Gmail.
 * TODO: Implement Gmail API OAuth2 flow.
 * For now, this provides the structure for when credentials are configured.
 */
async function fetchLinkedInAlertEmails(): Promise<EmailMessage[]> {
  // Gmail API implementation placeholder
  // When configured, this will:
  // 1. Connect to Gmail API with OAuth2
  // 2. Search: from:jobs-noreply@linkedin.com newer_than:1d
  // 3. Fetch message bodies
  // 4. Return parsed email structures

  logger.info('Gmail API integration pending configuration');
  logger.info('To enable: Set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN');

  return [];
}

/**
 * Parse job listings from a LinkedIn alert email body.
 * LinkedIn emails have a consistent structure with job cards.
 */
function parseLinkedInAlertEmail(email: EmailMessage): ParsedEmailJob[] {
  const jobs: ParsedEmailJob[] = [];
  const body = email.body;

  // LinkedIn job alert emails contain repeated patterns like:
  // <a href="https://www.linkedin.com/comm/jobs/view/...">Job Title</a>
  // Company Name · Location

  // Pattern 1: HTML links to job views
  const jobLinkPattern = /href="(https:\/\/www\.linkedin\.com\/(?:comm\/)?jobs\/view\/[^"]+)"[^>]*>([^<]+)<\/a>/gi;
  let match;

  while ((match = jobLinkPattern.exec(body)) !== null) {
    const url = match[1];
    const title = match[2].trim();

    if (!title || title.length < 3) continue;

    // Try to find company/location after the job link
    const afterLink = body.substring(match.index + match[0].length, match.index + match[0].length + 500);
    const companyMatch = afterLink.match(/(?:>|^)\s*([^<\n·]+?)\s*(?:·|<)/);
    const locationMatch = afterLink.match(/·\s*([^<\n·]+?)(?:\s*·|\s*<)/);

    jobs.push({
      title,
      company: companyMatch?.[1]?.trim() || 'Unknown',
      location: locationMatch?.[1]?.trim(),
      url: url.replace(/&amp;/g, '&'),
    });
  }

  return jobs;
}

function convertToRawListing(parsedJob: ParsedEmailJob): RawJobListing {
  const isRemote = parsedJob.location
    ? /remote/i.test(parsedJob.location)
    : false;

  return {
    externalId: parsedJob.url || `email-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    source: 'email_alert',
    sourceUrl: parsedJob.url || '',
    title: parsedJob.title,
    companyName: parsedJob.company,
    location: parsedJob.location,
    remoteStatus: isRemote ? 'remote' : undefined,
    applyUrl: parsedJob.url,
    applyType: 'direct_link',
    discoveredAt: new Date(),
  };
}

export async function fetchEmailAlertJobs(): Promise<IngestionResult> {
  const startTime = Date.now();
  const jobs: RawJobListing[] = [];
  const errors: Array<{ message: string; details?: unknown }> = [];

  try {
    const emails = await fetchLinkedInAlertEmails();

    if (emails.length === 0) {
      logger.info('No LinkedIn alert emails found (or Gmail not configured)');
    }

    for (const email of emails) {
      try {
        const parsedJobs = parseLinkedInAlertEmail(email);
        logger.info(`Parsed ${parsedJobs.length} jobs from email: ${email.subject}`);

        for (const parsed of parsedJobs) {
          jobs.push(convertToRawListing(parsed));
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        errors.push({ message: `Failed to parse email: ${email.subject}`, details: message });
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errors.push({ message: 'Email fetch failed', details: message });
    logger.warn('Email alert fetch failed', { error: message });
  }

  return {
    source: 'email_alert',
    jobs,
    errors,
    durationMs: Date.now() - startTime,
  };
}

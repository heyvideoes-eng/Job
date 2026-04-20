import { createLogger } from '../utils/logger.js';
import { generateDedupHash } from '../utils/hash.js';
import type { RawJobListing } from '../ingestion/types.js';
import type { CandidateProfile } from '../db/schema.js';

const logger = createLogger('processing:normalizer');

export interface NormalizedJob {
  // Core fields (cleaned)
  externalId: string;
  source: RawJobListing['source'];
  sourceUrl: string;
  title: string;
  companyName: string;
  companyUrl?: string;
  location: string;
  remoteStatus: 'remote' | 'hybrid' | 'onsite' | 'flexible' | null;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  salaryText?: string;
  seniorityLevel: string | null;
  employmentType: string | null;
  descriptionRaw: string;
  descriptionClean: string;
  applyUrl: string;
  applyType: string;
  hasEasyApply: boolean;
  requiresPortfolio: boolean;
  requiresAssessment: boolean;
  hasScreeningQuestions: boolean;
  dedupHash: string;
  postedAt: Date | null;
  discoveredAt: Date;
}

export interface NormalizationResult {
  normalized: NormalizedJob[];
  duplicatesRemoved: number;
  oldJobsRemoved: number;
  excludedRemoved: number;
}

/**
 * Strip HTML tags and normalize whitespace
 */
function cleanText(text: string | undefined | null): string {
  if (!text) return '';
  return text
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#\d+;/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extract seniority level from job title or description
 */
function extractSeniority(title: string, description: string): string | null {
  const combined = `${title} ${description}`.toLowerCase();

  if (/\b(?:intern|internship)\b/.test(combined)) return 'Intern';
  if (/\b(?:entry.level|junior|jr\.?|associate)\b/.test(combined)) return 'Junior';
  if (/\b(?:mid.level|mid-senior|intermediate)\b/.test(combined)) return 'Mid';
  if (/\b(?:senior|sr\.?)\b/.test(combined)) return 'Senior';
  if (/\b(?:staff)\b/.test(combined)) return 'Staff';
  if (/\b(?:principal)\b/.test(combined)) return 'Principal';
  if (/\b(?:lead|tech.lead)\b/.test(combined)) return 'Lead';
  if (/\b(?:manager|director|vp|vice.president|head\s+of)\b/.test(combined)) return 'Management';
  if (/\b(?:c-level|cto|ceo|cio|cfo)\b/.test(combined)) return 'Executive';

  return 'Mid'; // Default to mid-level
}

/**
 * Detect remote/hybrid/onsite status
 */
function detectWorkMode(
  rawStatus: string | undefined,
  location: string,
  description: string,
): 'remote' | 'hybrid' | 'onsite' | 'flexible' | null {
  if (rawStatus) return rawStatus as 'remote' | 'hybrid' | 'onsite' | 'flexible';

  const combined = `${location} ${description}`.toLowerCase();

  if (/\b(?:fully?\s+remote|100%\s+remote|work\s+from\s+(?:home|anywhere))\b/.test(combined)) {
    return 'remote';
  }
  if (/\bhybrid\b/.test(combined)) return 'hybrid';
  if (/\b(?:on-?site|in-?office|in-?person)\b/.test(combined)) return 'onsite';
  if (/\bflexible\b/.test(combined)) return 'flexible';

  return null;
}

/**
 * Detect if job requires portfolio/assessment/screening
 */
function detectRequirements(description: string): {
  requiresPortfolio: boolean;
  requiresAssessment: boolean;
  hasScreeningQuestions: boolean;
} {
  const lower = description.toLowerCase();

  return {
    requiresPortfolio: /\b(?:portfolio|work\s+samples|design\s+samples|case\s+study)\b/.test(lower),
    requiresAssessment: /\b(?:assessment|coding\s+challenge|take.home|technical\s+test)\b/.test(lower),
    hasScreeningQuestions: /\b(?:screening\s+questions?|application\s+questions?|cover\s+letter\s+required)\b/.test(lower),
  };
}

/**
 * Parse salary range from raw text
 */
function parseSalary(text: string | undefined): {
  min?: number;
  max?: number;
  currency?: string;
} {
  if (!text) return {};

  // Match patterns like "$80,000 - $120,000", "80K-120K", "₹15L-25L"
  const patterns = [
    // USD: $80,000 - $120,000
    /\$\s*([\d,]+)\s*[-–to]+\s*\$?\s*([\d,]+)/i,
    // USD: $80K - $120K
    /\$\s*(\d+)\s*[kK]\s*[-–to]+\s*\$?\s*(\d+)\s*[kK]/i,
    // INR: ₹15L - ₹25L
    /₹\s*(\d+)\s*[lL]\s*[-–to]+\s*₹?\s*(\d+)\s*[lL]/i,
    // Generic: 80000 - 120000
    /(\d{4,})\s*[-–to]+\s*(\d{4,})/,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      let min = parseInt(match[1].replace(/,/g, ''));
      let max = parseInt(match[2].replace(/,/g, ''));

      // Handle K suffix
      if (/[kK]/.test(text)) {
        min *= 1000;
        max *= 1000;
      }

      // Handle L (lakh) suffix
      if (/[lL]/.test(text) && text.includes('₹')) {
        min *= 100000;
        max *= 100000;
        return { min, max, currency: 'INR' };
      }

      // Detect currency
      let currency = 'USD';
      if (text.includes('₹') || text.includes('INR')) currency = 'INR';
      else if (text.includes('€') || text.includes('EUR')) currency = 'EUR';
      else if (text.includes('£') || text.includes('GBP')) currency = 'GBP';

      return { min, max, currency };
    }
  }

  return {};
}

/**
 * Normalize and deduplicate raw job listings.
 */
export function normalizeJobs(
  rawJobs: RawJobListing[],
  profile: CandidateProfile,
  existingHashes: Set<string>,
  options: { isProbe?: boolean } = {},
): NormalizationResult {
  const seen = new Set<string>();
  const normalized: NormalizedJob[] = [];
  let duplicatesRemoved = 0;
  let oldJobsRemoved = 0;
  let excludedRemoved = 0;

  const excludedCompanies = (profile.excludedCompanies || []).map((c: string) => c.toLowerCase());
  const excludedKeywords = (profile.excludedKeywords || []).map((k: string) => k.toLowerCase());
  const now = Date.now();
  const twentyFourHoursAgo = now - 24 * 60 * 60 * 1000;

  for (const raw of rawJobs) {
    // 1. Generate dedup hash
    const dedupHash = generateDedupHash(raw.title, raw.companyName, raw.location || '');

    // 2. Check for duplicates (within this batch and in DB)
    // For probes, we ignore the DB duplicate check so the user can see existing matches
    if (seen.has(dedupHash) || (!options.isProbe && existingHashes.has(dedupHash))) {
      duplicatesRemoved++;
      continue;
    }
    seen.add(dedupHash);

    // 3. Check time freshness (skip for probes)
    if (!options.isProbe && raw.postedAt && raw.postedAt.getTime() < twentyFourHoursAgo) {
      oldJobsRemoved++;
      continue;
    }

    // 4. Check excluded companies
    const companyLower = raw.companyName.toLowerCase();
    if (excludedCompanies.some((exc: string) => companyLower.includes(exc))) {
      excludedRemoved++;
      continue;
    }

    // 5. Check excluded keywords
    const titleLower = raw.title.toLowerCase();
    const descLower = (raw.descriptionText || raw.descriptionHtml || '').toLowerCase();
    if (excludedKeywords.some((kw: string) => titleLower.includes(kw) || descLower.includes(kw))) {
      excludedRemoved++;
      continue;
    }

    // 6. Normalize
    const descRaw = raw.descriptionHtml || raw.descriptionText || '';
    const descClean = cleanText(descRaw);
    const requirements = detectRequirements(descClean);
    const salary = parseSalary(raw.salaryText);

    normalized.push({
      externalId: raw.externalId,
      source: raw.source,
      sourceUrl: raw.sourceUrl,
      title: raw.title.trim(),
      companyName: raw.companyName.trim(),
      companyUrl: raw.companyUrl,
      location: raw.location?.trim() || 'Not specified',
      remoteStatus: detectWorkMode(raw.remoteStatus, raw.location || '', descClean),
      salaryMin: raw.salaryMin || salary.min,
      salaryMax: raw.salaryMax || salary.max,
      salaryCurrency: raw.salaryCurrency || salary.currency,
      salaryText: raw.salaryText,
      seniorityLevel: raw.seniorityLevel || extractSeniority(raw.title, descClean),
      employmentType: raw.employmentType || null,
      descriptionRaw: descRaw,
      descriptionClean: descClean,
      applyUrl: raw.applyUrl || raw.sourceUrl,
      applyType: raw.applyType || 'direct_link',
      hasEasyApply: raw.hasEasyApply || false,
      ...requirements,
      dedupHash,
      postedAt: raw.postedAt || null,
      discoveredAt: raw.discoveredAt,
    });
  }

  logger.info(
    `Normalization: ${normalized.length} valid, ${duplicatesRemoved} dupes, ${oldJobsRemoved} old, ${excludedRemoved} excluded`,
  );

  return { normalized, duplicatesRemoved, oldJobsRemoved, excludedRemoved };
}

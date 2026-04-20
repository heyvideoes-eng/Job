/**
 * Shared types for raw job data coming from different sources
 * before normalization.
 */

export interface RawJobListing {
  /** Unique ID from the source platform */
  externalId: string;
  /** Source identifier */
  source: 'google_cse' | 'lever' | 'greenhouse' | 'workable' | 'ashby' | 'indeed' | 'email_alert' | 'rss_feed' | 'manual';
  /** Original URL where the listing was found */
  sourceUrl: string;
  /** Job title */
  title: string;
  /** Company name */
  companyName: string;
  /** Company website URL */
  companyUrl?: string;
  /** Location text as provided */
  location?: string;
  /** Remote/hybrid/onsite classification */
  remoteStatus?: 'remote' | 'hybrid' | 'onsite' | 'flexible';
  /** Raw salary text */
  salaryText?: string;
  /** Parsed salary range */
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  /** Seniority level */
  seniorityLevel?: string;
  /** Employment type */
  employmentType?: string;
  /** Full job description (may be HTML) */
  descriptionHtml?: string;
  /** Plain text description */
  descriptionText?: string;
  /** Direct apply URL */
  applyUrl?: string;
  /** Type of apply mechanism */
  applyType?: 'easy_apply' | 'direct_link' | 'ats_form' | 'email';
  /** Whether Easy Apply is available */
  hasEasyApply?: boolean;
  /** When the job was posted */
  postedAt?: Date;
  /** When we discovered it */
  discoveredAt: Date;
  /** Any additional metadata from the source */
  metadata?: Record<string, unknown>;
}

export interface IngestionResult {
  source: string;
  jobs: RawJobListing[];
  errors: Array<{ message: string; details?: unknown }>;
  durationMs: number;
}

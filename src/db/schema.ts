import {
  pgTable,
  uuid,
  text,
  timestamp,
  boolean,
  real,
  integer,
  jsonb,
  pgEnum,
} from 'drizzle-orm/pg-core';

// ──────────────────────────────────────────
// Enums
// ──────────────────────────────────────────

export const jobSourceEnum = pgEnum('job_source', [
  'google_cse',
  'lever',
  'greenhouse',
  'workable',
  'ashby',
  'indeed',
  'email_alert',
  'rss_feed',
  'manual',
]);

export const decisionEnum = pgEnum('decision_type', [
  'auto_reject',
  'human_review',
  'high_priority',
  'skipped_visa',
  'skipped_excluded',
  'skipped_duplicate',
  'skipped_old',
  'skipped_applied',
]);

export const applicationStatusEnum = pgEnum('application_status', [
  'drafted',
  'ready',
  'approved',
  'submitted',
  'acknowledged',
  'interviewing',
  'rejected',
  'offered',
  'withdrawn',
]);

export const workModeEnum = pgEnum('work_mode', ['remote', 'hybrid', 'onsite', 'flexible']);

export const alertChannelEnum = pgEnum('alert_channel', ['email', 'slack', 'telegram']);

export const runStatusEnum = pgEnum('run_status', [
  'running',
  'completed',
  'failed',
  'partial',
]);

// ──────────────────────────────────────────
// Tables
// ──────────────────────────────────────────

export const candidateProfiles = pgTable('candidate_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  fullName: text('full_name').notNull(),
  email: text('email').notNull(),
  phone: text('phone'),
  locationCity: text('location_city').notNull(),
  locationCountry: text('location_country').notNull(),
  preferredTitles: jsonb('preferred_titles').$type<string[]>().notNull().default([]),
  preferredIndustries: jsonb('preferred_industries').$type<string[]>().notNull().default([]),
  skills: jsonb('skills').$type<string[]>().notNull().default([]),
  experienceLevel: text('experience_level').notNull(), // e.g., "5 years", "Senior"
  experienceYears: integer('experience_years').notNull().default(0),
  workMode: workModeEnum('work_mode').notNull().default('remote'),
  preferredLocations: jsonb('preferred_locations').$type<string[]>().notNull().default([]),
  salaryMin: integer('salary_min'),
  salaryMax: integer('salary_max'),
  salaryCurrency: text('salary_currency').default('USD'),
  noticePeriod: text('notice_period'),
  visaStatus: text('visa_status').notNull(),
  resumeFilePath: text('resume_file_path'),
  portfolioLinks: jsonb('portfolio_links').$type<Record<string, string>>().default({}),
  excludedCompanies: jsonb('excluded_companies').$type<string[]>().notNull().default([]),
  excludedKeywords: jsonb('excluded_keywords').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const jobListings = pgTable('job_listings', {
  id: uuid('id').primaryKey().defaultRandom(),
  externalId: text('external_id'),
  source: jobSourceEnum('source').notNull(),
  sourceUrl: text('source_url'),
  title: text('title').notNull(),
  companyName: text('company_name').notNull(),
  companyUrl: text('company_url'),
  location: text('location'),
  remoteStatus: workModeEnum('remote_status'),
  salaryMin: integer('salary_min'),
  salaryMax: integer('salary_max'),
  salaryCurrency: text('salary_currency'),
  salaryText: text('salary_text'), // raw salary text from listing
  seniorityLevel: text('seniority_level'),
  employmentType: text('employment_type'), // full-time, part-time, contract
  descriptionRaw: text('description_raw'),
  descriptionClean: text('description_clean'),
  extractedSkills: jsonb('extracted_skills').$type<string[]>().default([]),
  extractedIndustry: text('extracted_industry'),
  applyUrl: text('apply_url'),
  applyType: text('apply_type'), // easy_apply, direct_link, ats_form, email
  hasEasyApply: boolean('has_easy_apply').default(false),
  requiresPortfolio: boolean('requires_portfolio').default(false),
  requiresAssessment: boolean('requires_assessment').default(false),
  hasScreeningQuestions: boolean('has_screening_questions').default(false),
  dedupHash: text('dedup_hash').notNull(),
  postedAt: timestamp('posted_at'),
  discoveredAt: timestamp('discovered_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const jobScores = pgTable('job_scores', {
  id: uuid('id').primaryKey().defaultRandom(),
  jobId: uuid('job_id')
    .references(() => jobListings.id)
    .notNull(),
  candidateId: uuid('candidate_id')
    .references(() => candidateProfiles.id)
    .notNull(),
  titleScore: real('title_score').notNull().default(0),
  skillsScore: real('skills_score').notNull().default(0),
  experienceScore: real('experience_score').notNull().default(0),
  locationScore: real('location_score').notNull().default(0),
  industryScore: real('industry_score').notNull().default(0),
  salaryScore: real('salary_score').notNull().default(0),
  applyEaseScore: real('apply_ease_score').notNull().default(0),
  compositeScore: real('composite_score').notNull().default(0),
  decision: decisionEnum('decision').notNull(),
  decisionReason: text('decision_reason'),
  matchedSkills: jsonb('matched_skills').$type<string[]>().default([]),
  missingSkills: jsonb('missing_skills').$type<string[]>().default([]),
  scoredAt: timestamp('scored_at').defaultNow().notNull(),
});

export const applications = pgTable('applications', {
  id: uuid('id').primaryKey().defaultRandom(),
  jobId: uuid('job_id')
    .references(() => jobListings.id)
    .notNull(),
  candidateId: uuid('candidate_id')
    .references(() => candidateProfiles.id)
    .notNull(),
  scoreId: uuid('score_id').references(() => jobScores.id),
  status: applicationStatusEnum('status').notNull().default('drafted'),
  tailoredResumeSuggestion: text('tailored_resume_suggestion'),
  coverLetterText: text('cover_letter_text'),
  screeningAnswers: jsonb('screening_answers').$type<Record<string, string>>().default({}),
  outreachMessage: text('outreach_message'),
  recruiterName: text('recruiter_name'),
  recruiterLinkedin: text('recruiter_linkedin'),
  appliedAt: timestamp('applied_at'),
  followUpAt: timestamp('follow_up_at'),
  responseReceivedAt: timestamp('response_received_at'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const dailyRuns = pgTable('daily_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  runStartedAt: timestamp('run_started_at').defaultNow().notNull(),
  runCompletedAt: timestamp('run_completed_at'),
  status: runStatusEnum('status').notNull().default('running'),
  totalScanned: integer('total_scanned').default(0),
  totalWithin24h: integer('total_within_24h').default(0),
  totalShortlisted: integer('total_shortlisted').default(0),
  totalRejected: integer('total_rejected').default(0),
  totalReview: integer('total_review').default(0),
  totalDuplicatesSkipped: integer('total_duplicates_skipped').default(0),
  totalAlreadyApplied: integer('total_already_applied').default(0),
  totalExcluded: integer('total_excluded').default(0),
  totalVisaMismatch: integer('total_visa_mismatch').default(0),
  errorLog: jsonb('error_log').$type<Array<{ source: string; error: string; timestamp: string }>>().default([]),
  reportContent: text('report_content'),
});

export const runJobs = pgTable('run_jobs', {
  id: uuid('id').primaryKey().defaultRandom(),
  runId: uuid('run_id')
    .references(() => dailyRuns.id)
    .notNull(),
  jobId: uuid('job_id')
    .references(() => jobListings.id)
    .notNull(),
  scoreId: uuid('score_id').references(() => jobScores.id),
  actionTaken: text('action_taken').notNull(),
  processedAt: timestamp('processed_at').defaultNow().notNull(),
});

export const alertLogs = pgTable('alert_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  runId: uuid('run_id').references(() => dailyRuns.id),
  channel: alertChannelEnum('channel').notNull(),
  recipient: text('recipient'),
  status: text('status').notNull(), // sent, failed
  errorMessage: text('error_message'),
  sentAt: timestamp('sent_at').defaultNow().notNull(),
});

export const decisionLogs = pgTable('decision_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  jobId: uuid('job_id')
    .references(() => jobListings.id)
    .notNull(),
  candidateId: uuid('candidate_id')
    .references(() => candidateProfiles.id)
    .notNull(),
  decision: decisionEnum('decision').notNull(),
  reason: text('reason'),
  scoreBreakdown: jsonb('score_breakdown').$type<Record<string, number>>(),
  filtersApplied: jsonb('filters_applied').$type<string[]>().default([]),
  decidedAt: timestamp('decided_at').defaultNow().notNull(),
});

// ──────────────────────────────────────────
// Type exports
// ──────────────────────────────────────────

export type CandidateProfile = typeof candidateProfiles.$inferSelect;
export type NewCandidateProfile = typeof candidateProfiles.$inferInsert;
export type JobListing = typeof jobListings.$inferSelect;
export type NewJobListing = typeof jobListings.$inferInsert;
export type JobScore = typeof jobScores.$inferSelect;
export type NewJobScore = typeof jobScores.$inferInsert;
export type Application = typeof applications.$inferSelect;
export type NewApplication = typeof applications.$inferInsert;
export type DailyRun = typeof dailyRuns.$inferSelect;
export type DecisionLog = typeof decisionLogs.$inferSelect;

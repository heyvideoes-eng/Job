import { db } from '../db/index.js';
import { 
  candidateProfiles, 
  jobListings, 
  jobScores, 
  applications, 
  dailyRuns, 
  runJobs, 
  alertLogs, 
  decisionLogs,
} from '../db/schema.js';
import type { CandidateProfile, NewJobListing, NewJobScore } from '../db/schema.js';
import { eq, inArray } from 'drizzle-orm';
import { createLogger } from '../utils/logger.js';
import { runIngestion } from '../ingestion/index.js';
import { normalizeJobs, type NormalizedJob } from '../processing/normalizer.js';
import { extractJobData } from '../processing/skills-extractor.js';
import { scoreJob, type ScoreBreakdown } from '../scoring/engine.js';
import { makeDecision, type DecisionResult } from '../scoring/decision.js';
import { prepareApplicationPackage, type ApplicationPackage } from '../ai-prep/index.js';
import { 
  generateEmailReport, 
  generateSlackReport, 
  generateHtmlReport, 
  type DailyReportData 
} from '../reporting/generator.js';
import { dispatchAlerts } from '../alerts/index.js';
import { broadcast } from '../api/websocket.js';

const logger = createLogger('pipeline');

export interface PipelineResult {
  runId: string;
  success: boolean;
  stats: DailyReportData['stats'];
  topJobs: DailyReportData['topJobs'];
  reviewJobs: DailyReportData['reviewJobs'];
  errors: Array<{ source: string; message: string }>;
  durationMs: number;
}

/**
 * Execute the full daily pipeline:
 * 1. Load candidate profile
 * 2. Ingest from all sources
 * 3. Normalize & deduplicate
 * 4. Score & decide
 * 5. AI-prepare application packages for high-priority
 * 6. Generate & send reports
 * 7. Log everything to database
 */
export async function runPipeline(): Promise<PipelineResult> {
  const startTime = Date.now();
  const errors: Array<{ source: string; message: string }> = [];

  logger.info('═══════════════════════════════════════════');
  logger.info('  DAILY PIPELINE STARTING');
  logger.info('═══════════════════════════════════════════');

  // ── Step 0: Create daily run record ───────────────
  const [run] = await db.insert(dailyRuns).values({
    status: 'running',
  }).returning();
  const runId = run.id;
  logger.info(`Run ID: ${runId}`);

  broadcast('SCAN_STARTED', { runId, startTime: new Date() });

  try {
    // ── Step 1: Load candidate profile ───────────────
    logger.info('Step 1: Loading candidate profile...');
    const profiles = await db.select().from(candidateProfiles).limit(1);
    
    if (profiles.length === 0) {
      throw new Error('No candidate profile found. Run `npm run db:seed` first.');
    }
    const profile = profiles[0];
    logger.info(`Profile loaded: ${profile.fullName}`);

    // ── Step 2: Ingest from all sources ───────────────
    logger.info('Step 2: Ingesting from all sources...');
    const ingestionResult = await runIngestion(
      profile.preferredTitles as string[],
      profile.preferredLocations as string[],
    );

    for (const sourceResult of ingestionResult.sourceResults) {
      for (const err of sourceResult.errors) {
        errors.push({ source: sourceResult.source, message: err.message });
      }
    }

    // ── Step 3: Normalize & deduplicate ───────────────
    logger.info('Step 3: Normalizing and deduplicating...');
    
    // Get existing job hashes from DB
    const existingJobs = await db.select({ hash: jobListings.dedupHash }).from(jobListings);
    const existingHashes = new Set(existingJobs.map((j) => j.hash));

    // Get already-applied job hashes
    const appliedApps = await db
      .select({ jobId: applications.jobId })
      .from(applications)
      .where(inArray(applications.status, ['submitted', 'acknowledged', 'interviewing']));
    
    const appliedJobIds = new Set(appliedApps.map((a) => a.jobId));
    const appliedJobListings = appliedJobIds.size > 0 
      ? await db.select({ hash: jobListings.dedupHash }).from(jobListings).where(
          inArray(jobListings.id, [...appliedJobIds])
        )
      : [];
    const appliedHashes = new Set(appliedJobListings.map((j) => j.hash));

    const normResult = normalizeJobs(ingestionResult.allJobs, profile, existingHashes);

    // ── Step 4: Insert jobs into DB ───────────────
    logger.info('Step 4: Persisting jobs to database...');
    const insertedJobs: Array<{ id: string; normalized: NormalizedJob }> = [];

    for (const job of normResult.normalized) {
      try {
        const [inserted] = await db.insert(jobListings).values({
          externalId: job.externalId,
          source: job.source as any,
          sourceUrl: job.sourceUrl,
          title: job.title,
          companyName: job.companyName,
          companyUrl: job.companyUrl,
          location: job.location,
          remoteStatus: job.remoteStatus as any,
          salaryMin: job.salaryMin,
          salaryMax: job.salaryMax,
          salaryCurrency: job.salaryCurrency,
          salaryText: job.salaryText,
          seniorityLevel: job.seniorityLevel,
          employmentType: job.employmentType,
          descriptionRaw: job.descriptionRaw,
          descriptionClean: job.descriptionClean,
          applyUrl: job.applyUrl,
          applyType: job.applyType,
          hasEasyApply: job.hasEasyApply,
          requiresPortfolio: job.requiresPortfolio,
          requiresAssessment: job.requiresAssessment,
          hasScreeningQuestions: job.hasScreeningQuestions,
          dedupHash: job.dedupHash,
          postedAt: job.postedAt,
        }).returning();

        insertedJobs.push({ id: inserted.id, normalized: job });
        broadcast('JOB_FOUND', { title: job.title, company: job.companyName, location: job.location });
      } catch (err) {
        // Likely duplicate hash constraint — skip silently
        logger.debug(`Skipped duplicate job: ${job.title} at ${job.companyName}`);
      }
    }

    logger.info(`Inserted ${insertedJobs.length} new jobs`);

    // ── Step 5: Extract skills + Score + Decide ───────────────
    logger.info('Step 5: Scoring and making decisions...');
    
    const scoredJobs: Array<{
      dbId: string;
      job: NormalizedJob;
      extractedSkills: string[];
      extractedIndustry?: string;
      score: ScoreBreakdown;
      decision: DecisionResult;
    }> = [];

    for (const { id: dbId, normalized: job } of insertedJobs) {
      // Extract skills from JD
      const extracted = await extractJobData(job.title, job.descriptionClean);

      // Score
      const score = scoreJob(
        job,
        extracted.requiredSkills,
        extracted.industry,
        profile,
      );

      // Decide
      const decision = makeDecision(job, score, profile, appliedHashes);

      // Save score to DB
      const [savedScore] = await db.insert(jobScores).values({
        jobId: dbId,
        candidateId: profile.id,
        titleScore: score.titleScore,
        skillsScore: score.skillsScore,
        experienceScore: score.experienceScore,
        locationScore: score.locationScore,
        industryScore: score.industryScore,
        salaryScore: score.salaryScore,
        applyEaseScore: score.applyEaseScore,
        compositeScore: score.compositeScore,
        decision: decision.decision as any,
        decisionReason: decision.reason,
        matchedSkills: score.matchedSkills,
        missingSkills: score.missingSkills,
      }).returning();

      // Save decision log
      await db.insert(decisionLogs).values({
        jobId: dbId,
        candidateId: profile.id,
        decision: decision.decision as any,
        reason: decision.reason,
        scoreBreakdown: {
          title: score.titleScore,
          skills: score.skillsScore,
          experience: score.experienceScore,
          location: score.locationScore,
          industry: score.industryScore,
          salary: score.salaryScore,
          applyEase: score.applyEaseScore,
          composite: score.compositeScore,
        },
        filtersApplied: [],
      });

      // Save run-job link
      await db.insert(runJobs).values({
        runId,
        jobId: dbId,
        scoreId: savedScore.id,
        actionTaken: decision.decision,
      });

      // Update job with extracted skills
      await db.update(jobListings).set({
        extractedSkills: extracted.requiredSkills,
        extractedIndustry: extracted.industry,
        requiresPortfolio: extracted.requiresPortfolio || job.requiresPortfolio,
        requiresAssessment: extracted.requiresAssessment || job.requiresAssessment,
        hasScreeningQuestions: extracted.hasScreeningQuestions || job.hasScreeningQuestions,
      }).where(eq(jobListings.id, dbId));

      scoredJobs.push({
        dbId,
        job,
        extractedSkills: extracted.requiredSkills,
        extractedIndustry: extracted.industry,
        score,
        decision,
      });
    }

    // ── Step 6: Categorize results ───────────────
    const highPriority = scoredJobs
      .filter((j) => j.decision.decision === 'high_priority')
      .sort((a, b) => b.score.compositeScore - a.score.compositeScore);

    const humanReview = scoredJobs
      .filter((j) => j.decision.decision === 'human_review')
      .sort((a, b) => b.score.compositeScore - a.score.compositeScore);

    const autoRejected = scoredJobs.filter((j) => j.decision.decision === 'auto_reject');
    const skippedVisa = scoredJobs.filter((j) => j.decision.decision === 'skipped_visa');

    logger.info(`Results: ${highPriority.length} high priority, ${humanReview.length} review, ${autoRejected.length} rejected`);

    // ── Step 7: Prepare application packages for high-priority ───────────────
    logger.info('Step 7: Preparing application packages for high-priority jobs...');
    
    const topJobsWithPackages: DailyReportData['topJobs'] = [];

    for (let i = 0; i < highPriority.length; i++) {
      const entry = highPriority[i];
      let applicationPackage: ApplicationPackage | undefined;

      try {
        applicationPackage = await prepareApplicationPackage(entry.job, entry.score, profile);

        // Save application draft to DB
        await db.insert(applications).values({
          jobId: entry.dbId,
          candidateId: profile.id,
          status: 'drafted',
          tailoredResumeSuggestion: applicationPackage.tailoredResumeSuggestion,
          coverLetterText: applicationPackage.coverLetter,
          screeningAnswers: applicationPackage.screeningAnswers,
          outreachMessage: applicationPackage.outreachMessage,
        });
      } catch (err) {
        logger.error(`Failed to prepare package for ${entry.job.title}`, {
          error: err instanceof Error ? err.message : String(err),
        });
      }

      topJobsWithPackages.push({
        rank: i + 1,
        job: entry.job,
        score: entry.score,
        decision: entry.decision,
        applicationPackage,
      });
    }

    // ── Step 8: Generate & send reports ───────────────
    logger.info('Step 8: Generating reports and sending alerts...');

    const stats: DailyReportData['stats'] = {
      totalScanned: ingestionResult.totalScanned,
      totalWithin24h: normResult.normalized.length + normResult.duplicatesRemoved + normResult.oldJobsRemoved,
      totalShortlisted: highPriority.length,
      totalRejected: autoRejected.length,
      totalReview: humanReview.length,
      totalDuplicatesSkipped: normResult.duplicatesRemoved,
      totalAlreadyApplied: scoredJobs.filter((j) => j.decision.decision === 'skipped_applied').length,
      totalExcluded: normResult.excludedRemoved,
      totalVisaSkipped: skippedVisa.length,
    };

    const reviewJobs = humanReview.map((entry) => ({
      job: entry.job,
      score: entry.score,
      decision: entry.decision,
    }));

    const now = new Date();
    const reportData: DailyReportData = {
      date: now.toLocaleDateString('en-IN', { 
        weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
        timeZone: 'Asia/Kolkata',
      }),
      timestamp: now.toLocaleTimeString('en-IN', { 
        timeZone: 'Asia/Kolkata', hour12: true,
      }),
      stats,
      topJobs: topJobsWithPackages,
      reviewJobs,
      pipelineDurationMs: Date.now() - startTime,
      errors,
    };

    // Generate reports
    const emailText = generateEmailReport(reportData);
    const emailHtml = generateHtmlReport(reportData);
    const slackMsg = generateSlackReport(reportData);

    // Dispatch alerts
    const alertResults = await dispatchAlerts(
      `🎯 Job Report — ${reportData.date}: ${stats.totalShortlisted} shortlisted`,
      emailText,
      emailHtml,
      slackMsg,
      slackMsg, // Same format works for Telegram
    );

    // Log alert results
    for (const [channel, result] of Object.entries(alertResults) as Array<[string, { success: boolean; error?: string }]>) {
      await db.insert(alertLogs).values({
        runId,
        channel: channel as any,
        status: result.success ? 'sent' : 'failed',
        errorMessage: result.error,
      });
    }

    // ── Step 9: Update daily run ───────────────
    await db.update(dailyRuns).set({
      status: 'completed',
      runCompletedAt: new Date(),
      totalScanned: stats.totalScanned,
      totalWithin24h: stats.totalWithin24h,
      totalShortlisted: stats.totalShortlisted,
      totalRejected: stats.totalRejected,
      totalReview: stats.totalReview,
      totalDuplicatesSkipped: stats.totalDuplicatesSkipped,
      totalAlreadyApplied: stats.totalAlreadyApplied,
      totalExcluded: stats.totalExcluded,
      totalVisaMismatch: stats.totalVisaSkipped,
      errorLog: errors.map((e) => ({ ...e, timestamp: new Date().toISOString() })),
      reportContent: emailText,
    }).where(eq(dailyRuns.id, runId));

    const durationMs = Date.now() - startTime;
    broadcast('SCAN_COMPLETED', { runId, stats, durationMs });

    logger.info('═══════════════════════════════════════════');
    logger.info(`  PIPELINE COMPLETED in ${(durationMs / 1000).toFixed(1)}s`);
    logger.info(`  ${stats.totalShortlisted} shortlisted / ${stats.totalScanned} scanned`);
    logger.info('═══════════════════════════════════════════');

    // Print report to console
    console.log(emailText);

    return {
      runId,
      success: true,
      stats,
      topJobs: topJobsWithPackages,
      reviewJobs,
      errors,
      durationMs,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error('Pipeline failed', { error: message });

    // Update run as failed
    await db.update(dailyRuns).set({
      status: 'failed',
      runCompletedAt: new Date(),
      errorLog: [{ source: 'pipeline', error: message, timestamp: new Date().toISOString() }],
    }).where(eq(dailyRuns.id, runId));

    return {
      runId,
      success: false,
      stats: {
        totalScanned: 0,
        totalWithin24h: 0,
        totalShortlisted: 0,
        totalRejected: 0,
        totalReview: 0,
        totalDuplicatesSkipped: 0,
        totalAlreadyApplied: 0,
        totalExcluded: 0,
        totalVisaSkipped: 0,
      },
      topJobs: [],
      reviewJobs: [],
      errors: [{ source: 'pipeline', message }],
      durationMs: Date.now() - startTime,
    };
  }
}

/**
 * Perform a targeted manual search (probe) for a specific title/query.
 * Returns the results immediately for UI display.
 */
export async function probeSignal(query: string, location: string): Promise<any[]> {
  const startTime = Date.now();
  logger.info(`Manual Probe Triggered: "${query}" in "${location}"`);

  // 1. Load profile
  const [profile] = await db.select().from(candidateProfiles).limit(1);
  if (!profile) throw new Error('No candidate profile found');

  // 2. Targeted Ingestion
  const result = await runIngestion([query], [location]);
  
  // 3. Normalize & Persist
  const existingJobs = await db.select({ hash: jobListings.dedupHash }).from(jobListings);
  const existingHashes = new Set(existingJobs.map(j => j.hash));
  const normResult = normalizeJobs(result.allJobs, profile, existingHashes, { isProbe: true });

  const finalResults: any[] = [];

  for (const job of normResult.normalized) {
    try {
      const [inserted] = await db.insert(jobListings).values({
        externalId: job.externalId,
        source: job.source as any,
        sourceUrl: job.sourceUrl,
        title: job.title,
        companyName: job.companyName,
        location: job.location,
        remoteStatus: job.remoteStatus as any,
        descriptionRaw: job.descriptionRaw,
        descriptionClean: job.descriptionClean,
        applyUrl: job.applyUrl,
        applyType: job.applyType,
        dedupHash: job.dedupHash,
      }).returning();

      // Score
      const extracted = await extractJobData(job.title, job.descriptionClean);
      const score = scoreJob(job, extracted.requiredSkills, extracted.industry, profile);
      const decision = makeDecision(job, score, profile, new Set());

      const [savedScore] = await db.insert(jobScores).values({
        jobId: inserted.id,
        candidateId: profile.id,
        titleScore: score.titleScore,
        skillsScore: score.skillsScore,
        experienceScore: score.experienceScore,
        locationScore: score.locationScore,
        compositeScore: score.compositeScore,
        decision: decision.decision as any,
        decisionReason: decision.reason,
        matchedSkills: score.matchedSkills,
        missingSkills: score.missingSkills,
      }).returning();

      finalResults.push({ job: inserted, score: savedScore });
      broadcast('JOB_FOUND', { title: job.title, company: job.companyName, location: job.location, isProbe: true });
    } catch (err) {
      // Duplicate skip
    }
  }

  logger.info(`Probe completed: Found ${finalResults.length} new signals for "${query}"`);
  return finalResults;
}

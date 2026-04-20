import { config } from '../config/index.js';
import { createLogger } from '../utils/logger.js';
import type { ScoreBreakdown } from './engine.js';
import type { NormalizedJob } from '../processing/normalizer.js';
import type { CandidateProfile } from '../db/schema.js';

const logger = createLogger('scoring:decision');

export type Decision =
  | 'auto_reject'
  | 'human_review'
  | 'high_priority'
  | 'skipped_visa'
  | 'skipped_excluded'
  | 'skipped_duplicate'
  | 'skipped_old'
  | 'skipped_applied';

export interface DecisionResult {
  decision: Decision;
  reason: string;
  flagged: boolean;
  flagReason?: string;
}

/**
 * Apply decision rules to a scored job.
 */
export function makeDecision(
  job: NormalizedJob,
  score: ScoreBreakdown,
  profile: CandidateProfile,
  appliedJobHashes: Set<string>,
): DecisionResult {
  const thresholds = config.scoring;

  // Check if already applied
  if (appliedJobHashes.has(job.dedupHash)) {
    return {
      decision: 'skipped_applied',
      reason: 'Already applied to this position',
      flagged: false,
    };
  }

  // Check visa/work authorization requirements
  // If the job explicitly requires authorization the candidate doesn't have
  const visaStatus = profile.visaStatus?.toLowerCase() || '';
  const jobDesc = job.descriptionClean.toLowerCase();

  const requiresUSAuth =
    /\b(?:us\s+work\s+auth|authorized\s+to\s+work\s+in\s+(?:the\s+)?(?:us|united\s+states)|must\s+be\s+a?\s*us\s+citizen|no\s+(?:visa\s+)?sponsorship)\b/.test(
      jobDesc,
    );

  const requiresEUAuth =
    /\b(?:eu\s+work\s+(?:auth|permit)|right\s+to\s+work\s+in\s+(?:the\s+)?(?:eu|uk|europe))\b/.test(
      jobDesc,
    );

  if (requiresUSAuth && !visaStatus.includes('us')) {
    return {
      decision: 'skipped_visa',
      reason: 'Requires US work authorization — candidate does not have this',
      flagged: false,
    };
  }

  if (requiresEUAuth && !visaStatus.includes('eu') && !visaStatus.includes('uk')) {
    return {
      decision: 'skipped_visa',
      reason: 'Requires EU/UK work authorization — candidate does not have this',
      flagged: false,
    };
  }

  // Score-based decisions
  const compositeScore = score.compositeScore;

  if (compositeScore >= thresholds.humanReviewThreshold) {
    // High priority
    const flagged = job.requiresPortfolio || job.requiresAssessment;
    return {
      decision: 'high_priority',
      reason: `Score ${compositeScore}% — High priority match. ${score.titleMatchReason}. Skills: ${score.matchedSkills.length} matched.`,
      flagged,
      flagReason: flagged
        ? `Requires ${job.requiresPortfolio ? 'portfolio' : ''}${job.requiresPortfolio && job.requiresAssessment ? ' + ' : ''}${job.requiresAssessment ? 'assessment' : ''}`
        : undefined,
    };
  }

  if (compositeScore >= thresholds.autoRejectThreshold) {
    // Human review
    return {
      decision: 'human_review',
      reason: `Score ${compositeScore}% — Potential match, needs review. ${score.titleMatchReason}. Missing skills: ${score.missingSkills.slice(0, 3).join(', ')}`,
      flagged: false,
    };
  }

  // Auto reject
  return {
    decision: 'auto_reject',
    reason: `Score ${compositeScore}% — Below threshold (${thresholds.autoRejectThreshold}%). ${score.titleMatchReason}`,
    flagged: false,
  };
}

import { createLogger } from '../utils/logger.js';
import { config } from '../config/index.js';
import type { NormalizedJob } from '../processing/normalizer.js';
import type { CandidateProfile } from '../db/schema.js';

const logger = createLogger('scoring:engine');

export interface ScoreBreakdown {
  titleScore: number;
  skillsScore: number;
  experienceScore: number;
  locationScore: number;
  industryScore: number;
  salaryScore: number;
  applyEaseScore: number;
  compositeScore: number;
  matchedSkills: string[];
  missingSkills: string[];
  titleMatchReason: string;
  locationMatchReason: string;
  experienceMatchReason: string;
}

// ──────────────────────────────────────
// Title Matching
// ──────────────────────────────────────

function scoreTitleMatch(jobTitle: string, preferredTitles: string[]): { score: number; reason: string } {
  const jobLower = jobTitle.toLowerCase().trim();

  // Exact match
  for (const pref of preferredTitles) {
    if (jobLower === pref.toLowerCase().trim()) {
      return { score: 1.0, reason: `Exact match: "${pref}"` };
    }
  }

  // Contains match (e.g., "Senior Software Engineer" contains "Software Engineer")
  for (const pref of preferredTitles) {
    const prefLower = pref.toLowerCase().trim();
    if (jobLower.includes(prefLower) || prefLower.includes(jobLower)) {
      return { score: 0.9, reason: `Near match: "${pref}"` };
    }
  }

  // Word overlap scoring
  const jobWords = new Set(jobLower.split(/[\s\-\/,]+/).filter((w) => w.length > 2));
  let bestOverlap = 0;
  let bestTitle = '';

  for (const pref of preferredTitles) {
    const prefWords = new Set(pref.toLowerCase().split(/[\s\-\/,]+/).filter((w) => w.length > 2));
    const intersection = [...jobWords].filter((w) => prefWords.has(w));
    const overlap = intersection.length / Math.max(prefWords.size, 1);

    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestTitle = pref;
    }
  }

  if (bestOverlap >= 0.6) {
    return { score: 0.7 + bestOverlap * 0.2, reason: `Partial match: "${bestTitle}" (${Math.round(bestOverlap * 100)}% word overlap)` };
  }

  if (bestOverlap >= 0.3) {
    return { score: 0.4 + bestOverlap * 0.3, reason: `Weak match: "${bestTitle}" (${Math.round(bestOverlap * 100)}% word overlap)` };
  }

  return { score: 0.1, reason: 'No significant title match' };
}

// ──────────────────────────────────────
// Skills Matching
// ──────────────────────────────────────

function scoreSkillsMatch(
  requiredSkills: string[],
  candidateSkills: string[],
): { score: number; matched: string[]; missing: string[] } {
  if (requiredSkills.length === 0) {
    return { score: 0.5, matched: [], missing: [] }; // No skills listed, give neutral score
  }

  const candidateSet = new Set(candidateSkills.map((s) => s.toLowerCase().trim()));
  const matched: string[] = [];
  const missing: string[] = [];

  // Fuzzy matching: handle variations like "React.js" vs "React"
  const normalizeSkill = (s: string): string[] => {
    const base = s.toLowerCase().trim();
    const variants = [base];

    // Common normalizations
    if (base.includes('.js')) variants.push(base.replace('.js', ''));
    if (base.includes('js') && !base.includes('.js')) variants.push(base.replace('js', '.js'));
    if (base === 'react') variants.push('reactjs', 'react.js');
    if (base === 'node') variants.push('nodejs', 'node.js');
    if (base === 'vue') variants.push('vuejs', 'vue.js');
    if (base === 'postgres') variants.push('postgresql');
    if (base === 'postgresql') variants.push('postgres');
    if (base === 'mongo') variants.push('mongodb');
    if (base === 'mongodb') variants.push('mongo');
    if (base === 'k8s') variants.push('kubernetes');
    if (base === 'kubernetes') variants.push('k8s');
    if (base === 'amazon web services') variants.push('aws');
    if (base === 'aws') variants.push('amazon web services');
    if (base === 'google cloud') variants.push('gcp');
    if (base === 'gcp') variants.push('google cloud');

    return variants;
  };

  for (const required of requiredSkills) {
    const variants = normalizeSkill(required);
    const isMatched = variants.some((v) => candidateSet.has(v));

    if (isMatched) {
      matched.push(required);
    } else {
      missing.push(required);
    }
  }

  const score = matched.length / requiredSkills.length;
  return { score: Math.min(score, 1.0), matched, missing };
}

// ──────────────────────────────────────
// Experience Matching
// ──────────────────────────────────────

const SENIORITY_LEVELS: Record<string, number> = {
  'intern': 0,
  'junior': 1,
  'mid': 2,
  'senior': 3,
  'staff': 4,
  'principal': 5,
  'lead': 3.5,
  'management': 4,
  'executive': 5,
};

function scoreExperienceMatch(
  jobSeniority: string | null,
  candidateLevel: string,
  candidateYears: number,
): { score: number; reason: string } {
  if (!jobSeniority) {
    return { score: 0.6, reason: 'Seniority not specified in listing' };
  }

  const jobLevel = SENIORITY_LEVELS[jobSeniority.toLowerCase()] ?? 2;
  const candidateLevelNum = SENIORITY_LEVELS[candidateLevel.toLowerCase()] ?? 2;
  const diff = Math.abs(jobLevel - candidateLevelNum);

  if (diff === 0) return { score: 1.0, reason: `Exact seniority match: ${jobSeniority}` };
  if (diff <= 0.5) return { score: 0.9, reason: `Close seniority match (±0.5 level)` };
  if (diff <= 1) return { score: 0.7, reason: `Adjacent seniority level (±1)` };
  if (diff <= 2) return { score: 0.4, reason: `${diff} levels apart` };

  return { score: 0.1, reason: `Too far apart: ${jobSeniority} vs ${candidateLevel}` };
}

// ──────────────────────────────────────
// Location Matching
// ──────────────────────────────────────

function scoreLocationMatch(
  jobLocation: string,
  jobRemoteStatus: string | null,
  preferredLocations: string[],
  candidateCity: string,
  candidateCountry: string,
  preferredWorkMode: string,
): { score: number; reason: string } {
  const locLower = jobLocation.toLowerCase();
  const prefLower = preferredLocations.map((l) => l.toLowerCase());

  // Remote job + candidate prefers remote
  if (jobRemoteStatus === 'remote') {
    if (preferredWorkMode === 'remote' || prefLower.includes('remote')) {
      return { score: 1.0, reason: 'Remote job matches remote preference' };
    }
    return { score: 0.8, reason: 'Remote job available' };
  }

  // Exact city match
  if (locLower.includes(candidateCity.toLowerCase())) {
    return { score: 1.0, reason: `Exact city match: ${candidateCity}` };
  }

  // Preferred location match
  for (const pref of prefLower) {
    if (pref === 'remote') continue;
    if (locLower.includes(pref) || pref.includes(locLower)) {
      return { score: 0.9, reason: `Preferred location match: ${pref}` };
    }
  }

  // Same country
  if (locLower.includes(candidateCountry.toLowerCase())) {
    return { score: 0.7, reason: `Same country: ${candidateCountry}` };
  }

  // Hybrid with location
  if (jobRemoteStatus === 'hybrid') {
    return { score: 0.5, reason: 'Hybrid — may require relocation' };
  }

  return { score: 0.2, reason: `Location mismatch: ${jobLocation}` };
}

// ──────────────────────────────────────
// Industry Matching
// ──────────────────────────────────────

function scoreIndustryMatch(
  jobIndustry: string | undefined,
  preferredIndustries: string[],
): number {
  if (!jobIndustry || preferredIndustries.length === 0) return 0.5;

  const jobLower = jobIndustry.toLowerCase();
  const prefLower = preferredIndustries.map((i) => i.toLowerCase());

  // Exact match
  if (prefLower.includes(jobLower)) return 1.0;

  // Partial match
  for (const pref of prefLower) {
    if (jobLower.includes(pref) || pref.includes(jobLower)) return 0.8;
  }

  // Adjacent industries
  const adjacencyMap: Record<string, string[]> = {
    'technology': ['saas', 'developer tools', 'ai/ml', 'enterprise'],
    'saas': ['technology', 'developer tools', 'enterprise', 'fintech'],
    'fintech': ['technology', 'saas', 'e-commerce'],
    'ai/ml': ['technology', 'saas', 'developer tools'],
    'e-commerce': ['technology', 'saas', 'fintech'],
    'developer tools': ['technology', 'saas', 'ai/ml'],
  };

  const adjacent = adjacencyMap[jobLower] || [];
  for (const pref of prefLower) {
    if (adjacent.includes(pref)) return 0.6;
  }

  return 0.2;
}

// ──────────────────────────────────────
// Salary Matching
// ──────────────────────────────────────

function scoreSalaryMatch(
  jobSalaryMin: number | undefined,
  jobSalaryMax: number | undefined,
  candidateMin: number | undefined,
  candidateMax: number | undefined,
): number {
  // Neither has salary info
  if ((!jobSalaryMin && !jobSalaryMax) || (!candidateMin && !candidateMax)) {
    return 0.5; // Neutral
  }

  const jMin = jobSalaryMin || 0;
  const jMax = jobSalaryMax || jMin;
  const cMin = candidateMin || 0;
  const cMax = candidateMax || cMin;

  // Check overlap
  if (jMax >= cMin && jMin <= cMax) {
    return 1.0; // Ranges overlap
  }

  // Within 20%
  const gap = Math.min(Math.abs(jMin - cMax), Math.abs(jMax - cMin));
  const avgCandidate = (cMin + cMax) / 2;
  const gapPercent = avgCandidate > 0 ? gap / avgCandidate : 1;

  if (gapPercent <= 0.2) return 0.7;
  if (gapPercent <= 0.4) return 0.4;

  return 0.1;
}

// ──────────────────────────────────────
// Apply Ease Scoring
// ──────────────────────────────────────

function scoreApplyEase(
  applyType: string,
  hasEasyApply: boolean,
  requiresPortfolio: boolean,
  requiresAssessment: boolean,
): number {
  if (hasEasyApply) return 1.0;
  if (applyType === 'direct_link') return 0.9;
  if (applyType === 'ats_form' && !requiresPortfolio && !requiresAssessment) return 0.7;
  if (requiresPortfolio || requiresAssessment) return 0.3;
  if (applyType === 'email') return 0.5;

  return 0.5;
}

// ──────────────────────────────────────
// Main Scoring Function
// ──────────────────────────────────────

export function scoreJob(
  job: NormalizedJob,
  extractedSkills: string[],
  extractedIndustry: string | undefined,
  profile: CandidateProfile,
): ScoreBreakdown {
  const weights = config.scoring.weights;

  // Score each dimension
  const titleResult = scoreTitleMatch(job.title, profile.preferredTitles as string[]);
  const skillsResult = scoreSkillsMatch(
    extractedSkills.length > 0 ? extractedSkills : [], 
    profile.skills as string[],
  );
  const expResult = scoreExperienceMatch(
    job.seniorityLevel,
    profile.experienceLevel,
    profile.experienceYears,
  );
  const locResult = scoreLocationMatch(
    job.location,
    job.remoteStatus,
    profile.preferredLocations as string[],
    profile.locationCity,
    profile.locationCountry,
    profile.workMode || 'remote',
  );
  const industryScore = scoreIndustryMatch(
    extractedIndustry || job.source,
    profile.preferredIndustries as string[],
  );
  const salaryScore = scoreSalaryMatch(
    job.salaryMin,
    job.salaryMax,
    profile.salaryMin || undefined,
    profile.salaryMax || undefined,
  );
  const applyEase = scoreApplyEase(
    job.applyType,
    job.hasEasyApply,
    job.requiresPortfolio,
    job.requiresAssessment,
  );

  // Weighted composite
  const compositeScore = Math.round(
    (titleResult.score * weights.titleMatch +
      skillsResult.score * weights.skillsMatch +
      expResult.score * weights.experienceMatch +
      locResult.score * weights.locationMatch +
      industryScore * weights.industryMatch +
      salaryScore * weights.salaryMatch +
      applyEase * weights.applyEase) *
      100,
  );

  return {
    titleScore: Math.round(titleResult.score * 100) / 100,
    skillsScore: Math.round(skillsResult.score * 100) / 100,
    experienceScore: Math.round(expResult.score * 100) / 100,
    locationScore: Math.round(locResult.score * 100) / 100,
    industryScore: Math.round(industryScore * 100) / 100,
    salaryScore: Math.round(salaryScore * 100) / 100,
    applyEaseScore: Math.round(applyEase * 100) / 100,
    compositeScore,
    matchedSkills: skillsResult.matched,
    missingSkills: skillsResult.missing,
    titleMatchReason: titleResult.reason,
    locationMatchReason: locResult.reason,
    experienceMatchReason: expResult.reason,
  };
}

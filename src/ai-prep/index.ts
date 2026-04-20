import { config } from '../config/index.js';
import { createLogger } from '../utils/logger.js';
import { withRetry } from '../utils/retry.js';
import type { NormalizedJob } from '../processing/normalizer.js';
import type { ScoreBreakdown } from '../scoring/engine.js';
import type { CandidateProfile } from '../db/schema.js';

const logger = createLogger('ai-prep');

export interface ApplicationPackage {
  summary: string;
  tailoredResumeSuggestion: string;
  coverLetter: string;
  screeningAnswers: Record<string, string>;
  outreachMessage: string;
}

async function callLLM(systemPrompt: string, userPrompt: string): Promise<string> {
  const provider = config.llmProvider;

  if (provider === 'openai' && config.openaiApiKey) {
    const { default: OpenAI } = await import('openai');
    const client = new OpenAI({ apiKey: config.openaiApiKey });

    const response = await client.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.7,
      max_tokens: 2000,
    });

    return response.choices[0]?.message?.content || '';
  }

  if (provider === 'anthropic' && config.anthropicApiKey) {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    const client = new Anthropic({ apiKey: config.anthropicApiKey });

    const response = await client.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 2000,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    });

    const textBlock = response.content.find((b) => b.type === 'text');
    return textBlock?.text || '';
  }

  logger.warn('No LLM provider configured, returning template response');
  return '[LLM not configured — please set OPENAI_API_KEY or ANTHROPIC_API_KEY]';
}

function buildCandidateContext(profile: CandidateProfile): string {
  const portfolioText = profile.portfolioLinks 
    ? Object.entries(profile.portfolioLinks as Record<string, string>)
        .map(([key, url]) => `- ${key}: ${url}`)
        .join('\n')
    : 'None provided';

  return `
CANDIDATE PROFILE:
- Name: ${profile.fullName}
- Location: ${profile.locationCity}, ${profile.locationCountry}
- Experience: ${profile.experienceLevel} (${profile.experienceYears} years)
- Skills: ${(profile.skills as string[]).join(', ')}
- Preferred work mode: ${profile.workMode}
- Current visa/authorization: ${profile.visaStatus}

PORTFOLIO & LINKS:
${portfolioText}
`.trim();
}

function buildJobContext(job: NormalizedJob, score: ScoreBreakdown): string {
  return `
JOB DETAILS:
- Title: ${job.title}
- Company: ${job.companyName}
- Location: ${job.location} (${job.remoteStatus || 'not specified'})
- Seniority: ${job.seniorityLevel || 'not specified'}
- Salary: ${job.salaryText || 'not disclosed'}
- Match Score: ${score.compositeScore}%
- Matched Skills: ${score.matchedSkills.join(', ')}
- Missing Skills: ${score.missingSkills.join(', ')}

JOB DESCRIPTION:
${job.descriptionClean.substring(0, 2000)}
`.trim();
}

// ──────────────────────────────────────
// Summary Generator
// ──────────────────────────────────────

async function generateSummary(
  job: NormalizedJob,
  score: ScoreBreakdown,
  profile: CandidateProfile,
): Promise<string> {
  const prompt = `Write a 2-3 sentence summary explaining why this job is a good match for the candidate. Be specific about matching skills, experience, and role alignment.

${buildCandidateContext(profile)}

${buildJobContext(job, score)}`;

  return withRetry(
    () => callLLM('You are a career advisor writing concise job match summaries.', prompt),
    'Generate summary',
    { maxRetries: 2 },
  );
}

// ──────────────────────────────────────
// Resume Tailor
// ──────────────────────────────────────

async function generateResumeSuggestion(
  job: NormalizedJob,
  score: ScoreBreakdown,
  profile: CandidateProfile,
): Promise<string> {
  const prompt = `Based on the job description, suggest specific modifications to the candidate's resume. Include:
1. Key achievements/bullet points to emphasize or add
2. Skills to highlight or reorder
3. Experience sections to expand or adjust
4. Keywords from the JD to incorporate
5. Any sections to de-emphasize

${buildCandidateContext(profile)}

${buildJobContext(job, score)}`;

  return withRetry(
    () => callLLM('You are an expert resume writer and ATS optimization specialist.', prompt),
    'Generate resume suggestion',
    { maxRetries: 2 },
  );
}

// ──────────────────────────────────────
// Cover Letter Generator
// ──────────────────────────────────────

async function generateCoverLetter(
  job: NormalizedJob,
  score: ScoreBreakdown,
  profile: CandidateProfile,
): Promise<string> {
  const prompt = `Write a professional, concise cover letter (250-350 words) for this role. Include:
1. A compelling opening that shows genuine interest in the company
2. 2-3 specific examples connecting the candidate's skills/experience to the role requirements
3. Mention of matching skills: ${score.matchedSkills.slice(0, 5).join(', ')}
4. A confident closing with a clear call to action

Do NOT use generic phrases like "I'm excited to apply" or "I believe I would be a great fit."
Make it authentic and specific to this role.

${buildCandidateContext(profile)}

${buildJobContext(job, score)}`;

  return withRetry(
    () => callLLM('You are a professional career writer. Write authentic, non-generic cover letters.', prompt),
    'Generate cover letter',
    { maxRetries: 2 },
  );
}

// ──────────────────────────────────────
// Screening Q&A
// ──────────────────────────────────────

async function generateScreeningAnswers(
  job: NormalizedJob,
  profile: CandidateProfile,
): Promise<Record<string, string>> {
  const prompt = `Generate answers for common screening questions that might appear in the application for this role. Provide JSON with question-answer pairs.

Common questions to answer:
1. Why are you interested in this role?
2. What is your expected salary range?
3. What is your notice period?
4. Are you authorized to work in [location]?
5. How many years of experience do you have with [primary skill]?
6. Are you willing to relocate?
7. What is your preferred work arrangement?

Return ONLY valid JSON object with questions as keys and answers as values.

${buildCandidateContext(profile)}

JOB: ${job.title} at ${job.companyName}
Location: ${job.location}
Description excerpt: ${job.descriptionClean.substring(0, 500)}`;

  try {
    const response = await withRetry(
      () => callLLM('You are a career advisor. Return only valid JSON.', prompt),
      'Generate screening answers',
      { maxRetries: 2 },
    );

    const jsonStr = response.replace(/```json?\n?/g, '').replace(/```/g, '').trim();
    return JSON.parse(jsonStr);
  } catch {
    return {
      'Expected salary': `${profile.salaryMin || 'Negotiable'} - ${profile.salaryMax || 'Negotiable'} ${profile.salaryCurrency || 'USD'}`,
      'Notice period': profile.noticePeriod || 'Flexible',
      'Work authorization': profile.visaStatus || 'Please inquire',
    };
  }
}

// ──────────────────────────────────────
// Recruiter Outreach
// ──────────────────────────────────────

async function generateOutreachMessage(
  job: NormalizedJob,
  score: ScoreBreakdown,
  profile: CandidateProfile,
): Promise<string> {
  const prompt = `Write a short, professional LinkedIn message (80-120 words) to the hiring manager or recruiter for this role. The message should:
1. Reference the specific role
2. Briefly highlight 1-2 most relevant qualifications
3. Express genuine interest without being overly eager
4. End with a soft call to action

Do NOT be generic. Make it personal and specific.

${buildCandidateContext(profile)}

${buildJobContext(job, score)}`;

  return withRetry(
    () => callLLM('You write concise, professional networking messages. No fluff.', prompt),
    'Generate outreach',
    { maxRetries: 2 },
  );
}

// ──────────────────────────────────────
// Main Orchestrator
// ──────────────────────────────────────

export async function prepareApplicationPackage(
  job: NormalizedJob,
  score: ScoreBreakdown,
  profile: CandidateProfile,
): Promise<ApplicationPackage> {
  logger.info(`Preparing application package for: ${job.title} at ${job.companyName}`);

  try {
    // Run all AI generations in parallel
    const [summary, tailoredResumeSuggestion, coverLetter, screeningAnswers, outreachMessage] =
      await Promise.all([
        generateSummary(job, score, profile),
        generateResumeSuggestion(job, score, profile),
        generateCoverLetter(job, score, profile),
        generateScreeningAnswers(job, profile),
        generateOutreachMessage(job, score, profile),
      ]);

    logger.info(`Application package ready for: ${job.title} at ${job.companyName}`);

    return {
      summary,
      tailoredResumeSuggestion,
      coverLetter,
      screeningAnswers,
      outreachMessage,
    };
  } catch (err) {
    logger.error(`Failed to prepare application package for ${job.title}`, {
      error: err instanceof Error ? err.message : String(err),
    });

    return {
      summary: `Match score: ${score.compositeScore}%. Matched skills: ${score.matchedSkills.join(', ')}`,
      tailoredResumeSuggestion: '[Generation failed — please prepare manually]',
      coverLetter: '[Generation failed — please prepare manually]',
      screeningAnswers: {},
      outreachMessage: '[Generation failed — please prepare manually]',
    };
  }
}

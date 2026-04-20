import { config } from '../config/index.js';
import { createLogger } from '../utils/logger.js';
import { withRetry } from '../utils/retry.js';

const logger = createLogger('processing:skills-extractor');

/**
 * LLM-based skills and metadata extraction from job descriptions.
 * Uses structured JSON output to extract:
 * - Required skills
 * - Preferred skills
 * - Experience requirements
 * - Industry classification
 * - Key responsibilities
 */

export interface ExtractedJobData {
  requiredSkills: string[];
  preferredSkills: string[];
  experienceYearsMin?: number;
  experienceYearsMax?: number;
  seniorityLevel?: string;
  industry?: string;
  keyResponsibilities: string[];
  requiresPortfolio: boolean;
  requiresAssessment: boolean;
  hasScreeningQuestions: boolean;
  visaRequired?: boolean;
  workAuthorization?: string;
}

const EXTRACTION_PROMPT = `You are a job description analyst. Extract structured data from the following job description.

Return ONLY valid JSON with this exact schema:
{
  "requiredSkills": ["skill1", "skill2"],
  "preferredSkills": ["skill1", "skill2"],
  "experienceYearsMin": 3,
  "experienceYearsMax": 5,
  "seniorityLevel": "Senior",
  "industry": "Technology",
  "keyResponsibilities": ["resp1", "resp2"],
  "requiresPortfolio": false,
  "requiresAssessment": false,
  "hasScreeningQuestions": false,
  "visaRequired": false,
  "workAuthorization": null
}

Rules:
- Extract only explicitly mentioned skills from the JD
- Normalize skill names (e.g., "React.js" → "React", "node" → "Node.js")
- If experience years aren't mentioned, omit those fields
- seniorityLevel: one of "Intern", "Junior", "Mid", "Senior", "Staff", "Principal", "Lead", "Management", "Executive"
- industry: best-fit from Technology, SaaS, Fintech, E-commerce, Healthcare, AI/ML, Developer Tools, Enterprise, Gaming, Media, Education, Consulting, Other
- visaRequired: true if work authorization/visa sponsorship is mentioned as required
- workAuthorization: e.g., "US work authorization required", "EU residency required"

Job Description:
`;

async function callLLM(prompt: string): Promise<string> {
  const provider = config.llmProvider;

  if (provider === 'openai' && config.openaiApiKey) {
    const { default: OpenAI } = await import('openai');
    const client = new OpenAI({ apiKey: config.openaiApiKey });

    const response = await client.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.1,
      max_tokens: 1000,
      response_format: { type: 'json_object' },
    });

    return response.choices[0]?.message?.content || '{}';
  }

  if (provider === 'anthropic' && config.anthropicApiKey) {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    const client = new Anthropic({ apiKey: config.anthropicApiKey });

    try {
      const response = await client.messages.create({
        model: 'claude-3-5-sonnet-20240620', // Ensure using correct model
        max_tokens: 1000,
        messages: [{ role: 'user', content: prompt + '\n\nReturn ONLY valid JSON, no other text.' }],
      });

      const textBlock = response.content.find((b) => b.type === 'text');
      return textBlock?.text || '{}';
    } catch (err: any) {
      if (err.message?.includes('credit balance') || err.status === 400) {
        throw new Error('LLM_AUTH_OR_CREDIT_ERROR'); // Custom error for fail-fast
      }
      throw err;
    }
  }

  // Fallback: basic keyword extraction without LLM
  logger.warn('No LLM provider configured, using keyword-based extraction');
  return '{}';
}

/**
 * Extract structured job data from a job description using LLM.
 * Falls back to keyword-based extraction if no LLM is available.
 */
export async function extractJobData(
  title: string,
  description: string,
): Promise<ExtractedJobData> {
  const defaultResult: ExtractedJobData = {
    requiredSkills: [],
    preferredSkills: [],
    keyResponsibilities: [],
    requiresPortfolio: false,
    requiresAssessment: false,
    hasScreeningQuestions: false,
  };

  if (!description || description.length < 50) {
    return {
      ...defaultResult,
      ...extractSkillsByKeyword(title, description),
    };
  }

  // Truncate very long descriptions
  const truncatedDesc = description.substring(0, 3000);

  try {
    const response = await withRetry(
      () => callLLM(EXTRACTION_PROMPT + truncatedDesc),
      'LLM skills extraction',
      { 
        maxRetries: 2, 
        baseDelayMs: 2000,
        // Don't retry if it's a credit error
        shouldRetry: (err) => !err.message.includes('LLM_AUTH_OR_CREDIT_ERROR')
      },
    );

    // Parse JSON from response (handle markdown code blocks)
    const jsonStr = response.replace(/```json?\n?/g, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(jsonStr);

    return {
      requiredSkills: parsed.requiredSkills || [],
      preferredSkills: parsed.preferredSkills || [],
      experienceYearsMin: parsed.experienceYearsMin,
      experienceYearsMax: parsed.experienceYearsMax,
      seniorityLevel: parsed.seniorityLevel,
      industry: parsed.industry,
      keyResponsibilities: parsed.keyResponsibilities || [],
      requiresPortfolio: parsed.requiresPortfolio || false,
      requiresAssessment: parsed.requiresAssessment || false,
      hasScreeningQuestions: parsed.hasScreeningQuestions || false,
      visaRequired: parsed.visaRequired,
      workAuthorization: parsed.workAuthorization,
    };
  } catch (err) {
    logger.warn('LLM extraction failed, falling back to keyword extraction', {
      error: err instanceof Error ? err.message : String(err),
    });

    return {
      ...defaultResult,
      ...extractSkillsByKeyword(title, description),
    };
  }
}

/**
 * Fallback: keyword-based skills extraction without LLM.
 */
function extractSkillsByKeyword(
  title: string,
  description: string,
): Partial<ExtractedJobData> {
  const combined = `${title} ${description}`.toLowerCase();

  const skillPatterns: Record<string, RegExp> = {
    'JavaScript': /\bjavascript\b/,
    'TypeScript': /\btypescript\b/,
    'Python': /\bpython\b/,
    'React': /\breact(?:\.js)?\b/,
    'Next.js': /\bnext\.?js\b/,
    'Node.js': /\bnode\.?js\b/,
    'Vue.js': /\bvue(?:\.js)?\b/,
    'Angular': /\bangular\b/,
    'PostgreSQL': /\bpostgres(?:ql)?\b/,
    'MySQL': /\bmysql\b/,
    'MongoDB': /\bmongodb?\b/,
    'Redis': /\bredis\b/,
    'Docker': /\bdocker\b/,
    'Kubernetes': /\bkubernetes\b|\bk8s\b/,
    'AWS': /\baws\b|\bamazon web services\b/,
    'GCP': /\bgcp\b|\bgoogle cloud\b/,
    'Azure': /\bazure\b/,
    'GraphQL': /\bgraphql\b/,
    'REST API': /\brest(?:ful)?\s*api\b/,
    'Git': /\bgit(?:hub)?\b/,
    'CI/CD': /\bci\s*\/?\s*cd\b/,
    'Terraform': /\bterraform\b/,
    'Go': /\bgolang\b|\bgo\s+(?:lang|programming)\b/,
    'Rust': /\brust\b/,
    'Java': /\bjava\b(?!script)/,
    'C#': /\bc#\b|\.net\b/,
    'Swift': /\bswift\b/,
    'Kotlin': /\bkotlin\b/,
    'React Native': /\breact\s*native\b/,
    'Flutter': /\bflutter\b/,
    'Figma': /\bfigma\b/,
    'HTML': /\bhtml5?\b/,
    'CSS': /\bcss3?\b/,
    'Tailwind CSS': /\btailwind\b/,
    'SQL': /\bsql\b/,
    'Linux': /\blinux\b/,
    'System Design': /\bsystem\s*design\b/,
    'Microservices': /\bmicroservices?\b/,
    // HR & Business Skills
    'Talent Acquisition': /\btalent\s*acquisition|recruitment|hiring\b/,
    'HR Operations': /\bhr\s*ops|operations\b/,
    'Payroll': /\bpayroll|compensation\b/,
    'Employee Engagement': /\bemployee\s*engagement|culture\b/,
    'Performance Management': /\bperformance\s*management|appraisal\b/,
    'Labor Laws': /\blabor\s*laws|compliance\b/,
    'HRIS': /\bhris|workday|successfactors\b/,
    'Strategic Planning': /\bstrategic\s*planning|strategy\b/,
    'Data Analysis': /\bdata\s*analysis|analytics\b/,
    'Project Management': /\bproject\s*management|pmp\b/,
    'Stakeholder Management': /\bstakeholder\s*management\b/,
    'Business Development': /\bbusiness\s*development|sales\b/,
    'B2B Sales': /\bb2b\s*sales\b/,
    'CRM': /\bcrm|salesforce\b/,
  };

  const requiredSkills: string[] = [];
  for (const [skill, pattern] of Object.entries(skillPatterns)) {
    if (pattern.test(combined)) {
      requiredSkills.push(skill);
    }
  }

  return { requiredSkills };
}

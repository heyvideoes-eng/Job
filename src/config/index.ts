import dotenv from 'dotenv';
dotenv.config();

export const config = {
  // Database
  databaseUrl: process.env.DATABASE_URL || 'postgresql://localhost:5432/job_discovery',

  // Redis
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',

  // LLM
  llmProvider: (process.env.LLM_PROVIDER || 'openai') as 'openai' | 'anthropic' | 'google',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
  googleAiApiKey: process.env.GOOGLE_AI_API_KEY || '',

  // Google Custom Search
  googleCseApiKey: process.env.GOOGLE_CSE_API_KEY || '',
  googleCseEngineId: process.env.GOOGLE_CSE_ENGINE_ID || '',

  // Indeed
  indeedPublisherId: process.env.INDEED_PUBLISHER_ID || '',

  // ATS
  leverCompanySlugs: (process.env.LEVER_COMPANY_SLUGS || '').split(',').filter(Boolean),
  greenhouseBoardTokens: (process.env.GREENHOUSE_BOARD_TOKENS || '').split(',').filter(Boolean),

  // Gmail
  gmailClientId: process.env.GMAIL_CLIENT_ID || '',
  gmailClientSecret: process.env.GMAIL_CLIENT_SECRET || '',
  gmailRefreshToken: process.env.GMAIL_REFRESH_TOKEN || '',
  gmailUserEmail: process.env.GMAIL_USER_EMAIL || '',

  // SMTP
  smtpHost: process.env.SMTP_HOST || 'smtp.gmail.com',
  smtpPort: parseInt(process.env.SMTP_PORT || '587'),
  smtpUser: process.env.SMTP_USER || '',
  smtpPass: process.env.SMTP_PASS || '',
  alertEmailTo: process.env.ALERT_EMAIL_TO || '',

  // Slack
  slackWebhookUrl: process.env.SLACK_WEBHOOK_URL || '',

  // Telegram
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
  telegramChatId: process.env.TELEGRAM_CHAT_ID || '',

  // Scheduler
  cronSchedule: process.env.CRON_SCHEDULE || '30 6 * * *', // 12:00 PM IST
  timezone: process.env.TIMEZONE || 'Asia/Kolkata',

  // Misc
  logLevel: process.env.LOG_LEVEL || 'info',
  nodeEnv: process.env.NODE_ENV || 'development',

  // Scoring thresholds
  scoring: {
    autoRejectThreshold: 70,
    humanReviewThreshold: 85,
    weights: {
      titleMatch: 0.25,
      skillsMatch: 0.30,
      experienceMatch: 0.15,
      locationMatch: 0.10,
      industryMatch: 0.10,
      salaryMatch: 0.05,
      applyEase: 0.05,
    },
  },

  // Time window for job freshness (hours)
  jobFreshnessHours: 168,
} as const;

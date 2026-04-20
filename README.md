# 🎯 Job Discovery & Application Assistant

A compliant, production-ready job discovery and application assistant that runs daily at **12:00 PM IST**, scanning LinkedIn and ATS-linked vacancies for high-fit opportunities. It scores, filters, ranks jobs, and prepares tailored application packages — all without violating platform terms of service.

## ✨ Features

- **🔍 Multi-source ingestion** — Google Custom Search (LinkedIn jobs), Lever, Greenhouse, email alerts
- **🧠 AI-powered analysis** — LLM-based skills extraction, resume tailoring, cover letter generation
- **📊 6-dimension scoring** — Title, skills, experience, location, industry, salary matching
- **⚡ Automated daily pipeline** — Cron-scheduled at 12:00 PM IST with full audit trail
- **📱 Multi-channel alerts** — Email (HTML reports), Slack, Telegram
- **🖥️ Admin dashboard** — Premium dark-mode UI for job browsing, application tracking, and analytics
- **🔒 Compliance-first** — No scraping, no bots, no unauthorized automation

## 🏗️ Architecture

```
┌─────────────────────────────────────────────────────────┐
│                    SCHEDULER (12:00 PM IST)              │
├─────────────────┬───────────────────────────────────────┤
│   INGESTION     │  Google CSE · Lever · Greenhouse ·    │
│                 │  Email Alerts (4 sources in parallel)   │
├─────────────────┼───────────────────────────────────────┤
│   PROCESSING    │  Normalize → Dedup → Skills Extract    │
├─────────────────┼───────────────────────────────────────┤
│   SCORING       │  6-dimension weighted model (100%)     │
├─────────────────┼───────────────────────────────────────┤
│   DECISION      │  ≥85% → High Priority                 │
│                 │  70-84% → Human Review                 │
│                 │  <70% → Auto-Reject                    │
├─────────────────┼───────────────────────────────────────┤
│   AI PREP       │  Resume · Cover Letter · Q&A · Outreach│
├─────────────────┼───────────────────────────────────────┤
│   DELIVERY      │  Email Report · Slack · Telegram       │
│                 │  Admin Dashboard · Database             │
└─────────────────┴───────────────────────────────────────┘
```

## 🚀 Quick Start

### Prerequisites

- **Node.js** 18+ (v24 recommended)
- **PostgreSQL** 14+
- **Redis** 7+ (for job queues)
- At least one **LLM API key** (OpenAI or Anthropic)

### 1. Clone & Install

```bash
cd linkedln
npm install
```

### 2. Configure Environment

```bash
cp .env.example .env
# Edit .env with your credentials
```

**Required API keys** (at minimum):
- `DATABASE_URL` — PostgreSQL connection string
- `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` — For AI features
- `GOOGLE_CSE_API_KEY` + `GOOGLE_CSE_ENGINE_ID` — For job search ([Get a key](https://developers.google.com/custom-search/v1/introduction))

**Optional for enhanced features:**
- `LEVER_COMPANY_SLUGS` — Comma-separated Lever company slugs to monitor
- `GREENHOUSE_BOARD_TOKENS` — Comma-separated Greenhouse board tokens
- `SMTP_*` — Email alerts
- `SLACK_WEBHOOK_URL` — Slack notifications
- `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` — Telegram notifications

### 3. Set Up Database

```bash
# Create the database
createdb job_discovery

# Generate and run migrations
npm run db:generate
npm run db:migrate

# Seed your candidate profile
npm run db:seed
```

### 4. Start the System

```bash
# Start the scheduler + dashboard
npm run dev

# Or run the pipeline immediately
npm run pipeline
```

The dashboard is available at **http://localhost:3000**

### 5. Start with immediate run

```bash
npm start -- --run-now
```

## 📊 Scoring Model

| Dimension | Weight | Method |
|-----------|--------|--------|
| **Title Match** | 25% | Semantic + keyword overlap |
| **Skills Match** | 30% | Fuzzy matching with normalization |
| **Experience** | 15% | Seniority level proximity |
| **Location** | 10% | City/country/remote matching |
| **Industry** | 10% | Exact + adjacency mapping |
| **Salary** | 5% | Range overlap |
| **Apply Ease** | 5% | Easy Apply > Direct > ATS > Portfolio |

## 🔒 Compliance Strategy

| ✅ We DO | ❌ We DON'T |
|----------|-------------|
| Use official APIs (Lever, Greenhouse) | Scrape LinkedIn with bots |
| Parse LinkedIn email alerts | Use Selenium/Puppeteer on LinkedIn |
| Use Google Custom Search API | Spoof user agents |
| Prepare applications for human review | Auto-click Easy Apply |
| Open apply URLs in user's browser | Submit applications without approval |

## 📁 Project Structure

```
src/
├── index.ts                 # Main entry + scheduler
├── config/index.ts          # Configuration
├── db/
│   ├── schema.ts            # Drizzle ORM schema (8 tables)
│   ├── index.ts             # Database connection
│   └── seed.ts              # Seed candidate profile
├── ingestion/
│   ├── index.ts             # Parallel orchestrator
│   ├── google-search.ts     # Google CSE adapter
│   ├── lever.ts             # Lever public API
│   ├── greenhouse.ts        # Greenhouse public API
│   ├── email-alerts.ts      # LinkedIn email parser
│   └── types.ts             # Raw job types
├── processing/
│   ├── normalizer.ts        # Dedup + normalize + filter
│   └── skills-extractor.ts  # LLM-based extraction
├── scoring/
│   ├── engine.ts            # 6-dimension scoring
│   └── decision.ts          # Threshold logic
├── ai-prep/
│   └── index.ts             # Resume/cover letter/Q&A/outreach
├── reporting/
│   └── generator.ts         # Email/Slack/HTML reports
├── alerts/
│   └── index.ts             # Email/Slack/Telegram dispatch
├── pipeline/
│   ├── orchestrator.ts      # Full pipeline (9 steps)
│   └── run-once.ts          # Manual CLI runner
└── api/
    └── server.ts            # REST API + static file server
dashboard/
    └── index.html           # Admin dashboard (single file)
```

## 🗄️ Database Schema

8 tables tracking the full lifecycle:

- **candidate_profiles** — Job search preferences
- **job_listings** — All discovered jobs with dedup hash
- **job_scores** — Per-dimension scores and composite
- **applications** — Full application lifecycle tracking
- **daily_runs** — Pipeline execution audit log
- **run_jobs** — Which jobs were processed in each run
- **alert_logs** — Alert delivery tracking
- **decision_logs** — Every decision with full context

## 📬 Daily Report

The system generates three report formats:

1. **HTML Email** — Rich, dark-themed email with stats cards, job cards, and apply buttons
2. **Plain Text** — ASCII-formatted report with full details
3. **Slack/Telegram** — Concise summary with top 5 jobs

## 🛠️ Available Commands

| Command | Description |
|---------|-------------|
| `npm run dev` | Start scheduler + dashboard (watch mode) |
| `npm start` | Start in production mode |
| `npm start -- --run-now` | Start + immediately run pipeline |
| `npm run pipeline` | Run pipeline once (manual trigger) |
| `npm run db:generate` | Generate Drizzle migrations |
| `npm run db:migrate` | Apply database migrations |
| `npm run db:seed` | Seed candidate profile |

## 🔧 Adding More Job Sources

To add a new source, create a new file in `src/ingestion/` that exports a function matching this signature:

```typescript
import type { IngestionResult } from './types.js';

export async function fetchMySourceJobs(): Promise<IngestionResult> {
  return {
    source: 'my_source',
    jobs: [...],  // Array of RawJobListing
    errors: [],
    durationMs: 0,
  };
}
```

Then add it to `src/ingestion/index.ts` in the parallel fetch array.

## 📜 License

ISC

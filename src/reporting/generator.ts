import { createLogger } from '../utils/logger.js';
import type { ScoreBreakdown } from '../scoring/engine.js';
import type { DecisionResult } from '../scoring/decision.js';
import type { NormalizedJob } from '../processing/normalizer.js';
import type { ApplicationPackage } from '../ai-prep/index.js';

const logger = createLogger('reporting');

export interface DailyReportData {
  date: string;
  timestamp: string;
  stats: {
    totalScanned: number;
    totalWithin24h: number;
    totalShortlisted: number;
    totalRejected: number;
    totalReview: number;
    totalDuplicatesSkipped: number;
    totalAlreadyApplied: number;
    totalExcluded: number;
    totalVisaSkipped: number;
  };
  topJobs: Array<{
    rank: number;
    job: NormalizedJob;
    score: ScoreBreakdown;
    decision: DecisionResult;
    applicationPackage?: ApplicationPackage;
  }>;
  reviewJobs: Array<{
    job: NormalizedJob;
    score: ScoreBreakdown;
    decision: DecisionResult;
  }>;
  pipelineDurationMs: number;
  errors: Array<{ source: string; message: string }>;
}

// ──────────────────────────────────────
// Email Report (Full)
// ──────────────────────────────────────

export function generateEmailReport(data: DailyReportData): string {
  const { stats, topJobs, reviewJobs, date, timestamp } = data;

  let report = `
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  🎯 JOB DISCOVERY REPORT — ${date}
  Run completed at ${timestamp}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📊 PIPELINE SUMMARY
┌──────────────────────────────┬──────────┐
│ Total Jobs Scanned           │ ${String(stats.totalScanned).padStart(8)} │
│ Within Last 24 Hours         │ ${String(stats.totalWithin24h).padStart(8)} │
│ Shortlisted (≥85%)           │ ${String(stats.totalShortlisted).padStart(8)} │
│ For Review (70-84%)          │ ${String(stats.totalReview).padStart(8)} │
│ Auto-Rejected (<70%)         │ ${String(stats.totalRejected).padStart(8)} │
│ Duplicates Skipped           │ ${String(stats.totalDuplicatesSkipped).padStart(8)} │
│ Already Applied Skipped      │ ${String(stats.totalAlreadyApplied).padStart(8)} │
│ Excluded (Company/Keyword)   │ ${String(stats.totalExcluded).padStart(8)} │
│ Visa Mismatch Skipped        │ ${String(stats.totalVisaSkipped).padStart(8)} │
└──────────────────────────────┴──────────┘
`;

  // Top Jobs
  if (topJobs.length > 0) {
    report += `
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  🏆 TOP ${Math.min(topJobs.length, 10)} HIGH-PRIORITY JOBS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
`;

    for (const { rank, job, score, decision, applicationPackage } of topJobs.slice(0, 10)) {
      const postedAgo = job.postedAt
        ? getTimeAgo(job.postedAt)
        : 'Recently';

      report += `
#${rank} ⭐ ${score.compositeScore}% — ${job.title}
   🏢 ${job.companyName} | 📍 ${job.location} | ${job.remoteStatus || 'N/A'}
   💰 ${job.salaryText || 'Not disclosed'} | 📅 Posted ${postedAgo}
   🔗 ${job.applyUrl}
   
   WHY IT MATCHES:
   ✅ Title: ${score.titleMatchReason}
   ✅ Skills: ${score.matchedSkills.slice(0, 6).join(', ')} (${Math.round(score.skillsScore * 100)}% match)
   ✅ Experience: ${score.experienceMatchReason}
   ✅ Location: ${score.locationMatchReason}
`;

      if (decision.flagged) {
        report += `   ⚠️  FLAGGED: ${decision.flagReason}\n`;
      }

      if (applicationPackage?.summary) {
        report += `\n   📝 ${applicationPackage.summary}\n`;
      }

      report += `   ─────────────────────────────────────\n`;
    }
  } else {
    report += `
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  No high-priority jobs found today.
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
`;
  }

  // Review Jobs
  if (reviewJobs.length > 0) {
    report += `
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  👀 JOBS REQUIRING MANUAL REVIEW (${reviewJobs.length})
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
`;

    for (const { job, score, decision } of reviewJobs.slice(0, 20)) {
      report += `• ${score.compositeScore}% — ${job.title} @ ${job.companyName}\n`;
      report += `  ${decision.reason}\n`;
      report += `  🔗 ${job.applyUrl}\n\n`;
    }
  }

  // Errors
  if (data.errors.length > 0) {
    report += `
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  ⚠️ ERRORS (${data.errors.length})
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
`;
    for (const err of data.errors) {
      report += `• [${err.source}] ${err.message}\n`;
    }
  }

  report += `
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Pipeline Duration: ${(data.pipelineDurationMs / 1000).toFixed(1)}s
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
`;

  return report;
}

// ──────────────────────────────────────
// Slack / Telegram Report (Concise)
// ──────────────────────────────────────

export function generateSlackReport(data: DailyReportData): string {
  const { stats, topJobs, reviewJobs, date } = data;

  let msg = `🎯 *Daily Job Report — ${date}*\n\n`;
  msg += `📊 *${stats.totalShortlisted}* shortlisted / *${stats.totalScanned}* scanned\n\n`;

  if (topJobs.length > 0) {
    msg += `🏆 *Top ${Math.min(topJobs.length, 5)} Jobs:*\n`;
    for (const { rank, job, score } of topJobs.slice(0, 5)) {
      msg += `${rank}. *${score.compositeScore}%* — ${job.title} @ ${job.companyName}\n`;
      msg += `   📍 ${job.location} | ${job.remoteStatus || ''}\n`;
      msg += `   🔗 ${job.applyUrl}\n\n`;
    }
  } else {
    msg += `_No high-priority jobs found today._\n\n`;
  }

  if (reviewJobs.length > 0) {
    msg += `👀 *${reviewJobs.length}* jobs need manual review\n`;
  }

  if (stats.totalShortlisted > 0) {
    msg += `✅ *${stats.totalShortlisted}* ready for submission (pending approval)\n`;
  }

  return msg;
}

// ──────────────────────────────────────
// HTML Email Report
// ──────────────────────────────────────

export function generateHtmlReport(data: DailyReportData): string {
  const { stats, topJobs, reviewJobs, date, timestamp } = data;

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Job Discovery Report — ${date}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0f0f23; color: #e0e0e0; margin: 0; padding: 20px; }
  .container { max-width: 700px; margin: 0 auto; }
  .header { background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 24px; border-radius: 12px; margin-bottom: 20px; }
  .header h1 { color: #fff; margin: 0; font-size: 22px; }
  .header p { color: rgba(255,255,255,0.8); margin: 4px 0 0; font-size: 14px; }
  .stats-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 20px; }
  .stat-card { background: #1a1a3e; border-radius: 8px; padding: 16px; border: 1px solid #2a2a5e; }
  .stat-card .number { font-size: 28px; font-weight: 700; color: #667eea; }
  .stat-card .label { font-size: 12px; color: #888; text-transform: uppercase; letter-spacing: 1px; }
  .section { background: #1a1a3e; border-radius: 12px; padding: 20px; margin-bottom: 16px; border: 1px solid #2a2a5e; }
  .section h2 { color: #667eea; margin: 0 0 16px; font-size: 16px; }
  .job-card { background: #12122a; border-radius: 8px; padding: 16px; margin-bottom: 12px; border-left: 4px solid #667eea; }
  .job-card.review { border-left-color: #f0a500; }
  .job-title { font-size: 16px; font-weight: 600; color: #fff; }
  .job-meta { font-size: 13px; color: #888; margin: 4px 0; }
  .job-score { display: inline-block; background: #667eea; color: #fff; padding: 2px 8px; border-radius: 12px; font-size: 12px; font-weight: 600; }
  .job-score.review { background: #f0a500; color: #000; }
  .skills { margin-top: 8px; }
  .skill-tag { display: inline-block; background: #2a2a5e; color: #a0a0ff; padding: 2px 8px; border-radius: 4px; font-size: 11px; margin: 2px; }
  .apply-btn { display: inline-block; background: #667eea; color: white; text-decoration: none; padding: 8px 16px; border-radius: 6px; font-size: 13px; margin-top: 8px; }
  .apply-btn:hover { background: #5a6fd6; }
  .match-reason { font-size: 13px; color: #a0ffa0; margin-top: 6px; }
  .flag { color: #f0a500; font-size: 13px; }
</style>
</head>
<body>
<div class="container">
  <div class="header">
    <h1>🎯 Job Discovery Report</h1>
    <p>${date} • Completed at ${timestamp}</p>
  </div>

  <div class="stats-grid">
    <div class="stat-card">
      <div class="number">${stats.totalScanned}</div>
      <div class="label">Jobs Scanned</div>
    </div>
    <div class="stat-card">
      <div class="number">${stats.totalShortlisted}</div>
      <div class="label">Shortlisted</div>
    </div>
    <div class="stat-card">
      <div class="number">${stats.totalReview}</div>
      <div class="label">Need Review</div>
    </div>
    <div class="stat-card">
      <div class="number">${stats.totalRejected}</div>
      <div class="label">Rejected</div>
    </div>
  </div>

  ${topJobs.length > 0 ? `
  <div class="section">
    <h2>🏆 Top ${Math.min(topJobs.length, 10)} High-Priority Jobs</h2>
    ${topJobs.slice(0, 10).map(({ rank, job, score, decision, applicationPackage }) => `
    <div class="job-card">
      <span class="job-score">${score.compositeScore}%</span>
      <div class="job-title">#${rank} ${job.title}</div>
      <div class="job-meta">🏢 ${job.companyName} • 📍 ${job.location} • ${job.remoteStatus || ''}</div>
      ${job.salaryText ? `<div class="job-meta">💰 ${job.salaryText}</div>` : ''}
      <div class="match-reason">✅ ${score.titleMatchReason}</div>
      <div class="skills">
        ${score.matchedSkills.slice(0, 8).map(s => `<span class="skill-tag">✓ ${s}</span>`).join('')}
      </div>
      ${decision.flagged ? `<div class="flag">⚠️ ${decision.flagReason}</div>` : ''}
      <a href="${job.applyUrl}" class="apply-btn">Apply Now →</a>
    </div>
    `).join('')}
  </div>
  ` : ''}

  ${reviewJobs.length > 0 ? `
  <div class="section">
    <h2>👀 Jobs Requiring Review (${reviewJobs.length})</h2>
    ${reviewJobs.slice(0, 15).map(({ job, score, decision }) => `
    <div class="job-card review">
      <span class="job-score review">${score.compositeScore}%</span>
      <div class="job-title">${job.title}</div>
      <div class="job-meta">🏢 ${job.companyName} • 📍 ${job.location}</div>
      <div class="job-meta" style="color: #ccc;">${decision.reason}</div>
      <a href="${job.applyUrl}" class="apply-btn" style="background: #f0a500; color: #000;">Review →</a>
    </div>
    `).join('')}
  </div>
  ` : ''}

</div>
</body>
</html>`;
}

// ──────────────────────────────────────
// Helpers
// ──────────────────────────────────────

function getTimeAgo(date: Date): string {
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

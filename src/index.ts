import cron from 'node-cron';
import { config } from './config/index.js';
import { runPipeline } from './pipeline/orchestrator.js';
import { closeDb } from './db/index.js';
import { startApiServer } from './api/server.js';
import { createLogger } from './utils/logger.js';

const logger = createLogger('main');

// Start API server & dashboard
startApiServer(3000);

logger.info('═══════════════════════════════════════════');
logger.info('  JOB DISCOVERY ASSISTANT');
logger.info('  Version 1.0.0');
logger.info('═══════════════════════════════════════════');
logger.info(`Schedule: ${config.cronSchedule} (${config.timezone})`);
logger.info(`LLM Provider: ${config.llmProvider}`);
logger.info(`Environment: ${config.nodeEnv}`);
logger.info('');

// ── Scheduler ───────────────────────────
const scheduledTask = cron.schedule(
  config.cronSchedule,
  async () => {
    logger.info('⏰ Scheduled run triggered');
    try {
      await runPipeline();
    } catch (err) {
      logger.error('Scheduled run failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },
  {
    timezone: config.timezone,
    scheduled: true,
  },
);

logger.info('✅ Scheduler active. Waiting for next trigger...');
logger.info(`   Next run: 12:00 PM IST daily`);
logger.info('   Press Ctrl+C to stop');
logger.info('');

// ── Graceful shutdown ───────────────────
async function shutdown(signal: string) {
  logger.info(`\n${signal} received. Shutting down gracefully...`);
  scheduledTask.stop();
  await closeDb();
  logger.info('Goodbye! 👋');
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// ── Optional: run immediately on start ───
if (process.argv.includes('--run-now')) {
  logger.info('--run-now flag detected, running pipeline immediately...');
  runPipeline().catch((err) => {
    logger.error('Immediate run failed', { error: err instanceof Error ? err.message : String(err) });
  });
}

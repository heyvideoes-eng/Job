/**
 * Run the pipeline once (for testing or manual trigger).
 * Usage: npm run pipeline
 */
import { runPipeline } from './orchestrator.js';
import { closeDb } from '../db/index.js';
import { createLogger } from '../utils/logger.js';

const logger = createLogger('run-once');

async function main() {
  logger.info('Manual pipeline run triggered');
  
  try {
    const result = await runPipeline();
    
    if (result.success) {
      logger.info('Pipeline completed successfully', {
        runId: result.runId,
        shortlisted: result.stats.totalShortlisted,
        scanned: result.stats.totalScanned,
        durationSec: (result.durationMs / 1000).toFixed(1),
      });
    } else {
      logger.error('Pipeline completed with errors', {
        errors: result.errors,
      });
      process.exitCode = 1;
    }
  } catch (err) {
    logger.error('Pipeline crashed', {
      error: err instanceof Error ? err.message : String(err),
    });
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}

main();

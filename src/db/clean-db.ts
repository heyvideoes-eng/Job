import { db } from './index.js';
import { 
  jobListings, 
  jobScores, 
  applications, 
  dailyRuns, 
  runJobs, 
  alertLogs, 
  decisionLogs 
} from './schema.js';
import { sql } from 'drizzle-orm';
import { createLogger } from '../utils/logger.js';

const logger = createLogger('db:clean');

/**
 * Flush all job-related data to ensure a clean state.
 */
async function clean() {
  logger.info('Starting System Flush: Purging all job signals and related data...');

  try {
    // Truncate tables in order of dependency
    await db.execute(sql`TRUNCATE TABLE ${runJobs} CASCADE`);
    await db.execute(sql`TRUNCATE TABLE ${jobScores} CASCADE`);
    await db.execute(sql`TRUNCATE TABLE ${applications} CASCADE`);
    await db.execute(sql`TRUNCATE TABLE ${decisionLogs} CASCADE`);
    await db.execute(sql`TRUNCATE TABLE ${alertLogs} CASCADE`);
    await db.execute(sql`TRUNCATE TABLE ${jobListings} CASCADE`);
    await db.execute(sql`TRUNCATE TABLE ${dailyRuns} CASCADE`);

    logger.info('System Flush complete. All legacy job data purged.');
  } catch (err) {
    logger.error('Flush failed', err);
    process.exit(1);
  }
}

clean()
  .then(() => process.exit(0))
  .catch((err) => {
    logger.error('Cleanup failed', err);
    process.exit(1);
  });

import { db } from './index.js';
import { jobListings, jobScores, candidateProfiles } from './schema.js';
import { createLogger } from '../utils/logger.js';
import { v4 as uuidv4 } from 'uuid';

const logger = createLogger('db:sample-seed');

/**
 * Seed the database with sample high-quality jobs to showcase the frontend.
 */
async function seedSamples() {
  logger.info('Injecting sample job signals for frontend demonstration...');

  const [candidate] = await db.select().from(candidateProfiles).limit(1);
  if (!candidate) {
    logger.error('No candidate profile found. Please run seed first.');
    return;
  }

  const jobs = [
    {
      id: uuidv4(),
      title: 'Human Resources Manager (Remote)',
      companyName: 'TechFlow Systems',
      location: 'Remote, India',
      source: 'google_cse' as const,
      sourceUrl: 'https://www.linkedin.com/jobs/view/hr-manager-techflow-123456789',
      applyUrl: 'https://www.linkedin.com/jobs/view/hr-manager-techflow-123456789',
      descriptionRaw: 'We are looking for an experienced HR Manager to join our growing tech team...',
      descriptionClean: 'Looking for an experienced HR Manager for a growing tech team. Key responsibilities include talent acquisition, employee engagement, and HR operations.',
      dedupHash: 'sample_hash_linkedin_1',
    },
    {
      id: uuidv4(),
      title: 'Senior Talent Acquisition Specialist',
      companyName: 'Global Cloud Inc.',
      location: 'Jaipur, India (Hybrid)',
      source: 'google_cse' as const,
      sourceUrl: 'https://www.linkedin.com/jobs/view/senior-ta-specialist-globalcloud-987654321',
      applyUrl: 'https://www.linkedin.com/jobs/view/senior-ta-specialist-globalcloud-987654321',
      descriptionRaw: 'Senior Talent Acquisition Specialist needed for our Jaipur office...',
      descriptionClean: 'Senior Talent Acquisition Specialist needed for Jaipur office. Focus on hiring for tech roles and building organizational development.',
      dedupHash: 'sample_hash_linkedin_2',
    }
  ];

  for (const job of jobs) {
    const [insertedJob] = await db.insert(jobListings).values(job).returning();
    
    // Add a corresponding score
    await db.insert(jobScores).values({
      jobId: insertedJob.id,
      candidateId: candidate.id,
      titleScore: 90,
      skillsScore: 85,
      experienceScore: 90,
      locationScore: 80,
      compositeScore: 88,
      decision: 'high_priority',
      decisionReason: 'Strong alignment with your core HR skills and preferred job titles. The remote/hybrid nature matches your work mode preferences.',
      matchedSkills: ['Talent Acquisition', 'Hiring', 'Employee Engagement'],
      missingSkills: ['Power BI'],
    });
  }

  logger.info('Sample signals injected successfully.');
}

seedSamples()
  .then(() => process.exit(0))
  .catch((err) => {
    logger.error('Sample seed failed', err);
    process.exit(1);
  });

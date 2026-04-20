import { db } from './index.js';
import { candidateProfiles } from './schema.js';
import { createLogger } from '../utils/logger.js';

const logger = createLogger('db:seed');

/**
 * Seed the database with a default candidate profile.
 * Edit the values below to match the actual candidate.
 */
async function seed() {
  logger.info('Seeding candidate profile...');

  const existing = await db.select().from(candidateProfiles).limit(1);

  if (existing.length > 0) {
    logger.info('Candidate profile already exists, skipping seed.', { id: existing[0].id });
    return;
  }

  const [profile] = await db
    .insert(candidateProfiles)
    .values({
      fullName: 'Vishakha Rajpurohit',
      email: 'vishakha.hr@example.com',
      phone: '+91-XXXXXXXXXX',
      locationCity: 'Jaipur',
      locationCountry: 'India',
      preferredTitles: [
        'HR Manager',
        'HR Executive',
        'HR Business Partner',
        'Talent Acquisition Specialist',
        'Human Resources',
        'People Operations',
      ],
      preferredIndustries: [
        'Technology',
        'SaaS',
        'Professional Services',
        'Fintech',
        'Consulting',
      ],
      skills: [
        'Talent Acquisition',
        'Employee Engagement',
        'Performance Management',
        'HR Operations',
        'Data Analytics & Reporting',
        'Power BI',
        'Tableau',
        'Microsoft Excel',
        'Microsoft Office',
        'Onboarding Process Execution',
        'Organisational Development',
        'HR Analytics',
        'Hiring',
        'Training',
      ],
      experienceLevel: 'Mid-Level',
      experienceYears: 3,
      workMode: 'remote',
      preferredLocations: ['Remote', 'India', 'Jaipur'],
      salaryMin: 500000, // Placeholder: 5 LPA
      salaryMax: 1200000, // Placeholder: 12 LPA
      salaryCurrency: 'INR',
      noticePeriod: '30 days',
      visaStatus: 'Indian Citizen – Based in Jaipur',
      resumeFilePath: './data/vishakha_resume.pdf',
      portfolioLinks: {
        linkedin: 'https://linkedin.com/in/vishakha-rajpurohit',
      },
      excludedCompanies: [],
      excludedKeywords: ['intern', 'internship', 'unpaid', 'volunteer', 'graduate trainee'],
    })
    .returning();

  logger.info('Candidate profile seeded successfully', { id: profile.id });
}

seed()
  .then(() => process.exit(0))
  .catch((err) => {
    logger.error('Seed failed', err);
    process.exit(1);
  });

import { db } from './index.js';
import { jobListings } from './schema.js';

async function checkUrls() {
  const jobs = await db.select().from(jobListings).limit(10);
  console.log(JSON.stringify(jobs.map(j => ({
    title: j.title,
    company: j.companyName,
    url: j.applyUrl
  })), null, 2));
  process.exit(0);
}

checkUrls();

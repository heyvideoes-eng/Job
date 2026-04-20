import postgres from 'postgres';
import dotenv from 'dotenv';

dotenv.config();

async function setup() {
  const fullUrl = process.env.DATABASE_URL || 'postgresql://localhost:5432/job_discovery';
  const url = new URL(fullUrl);
  const dbName = url.pathname.substring(1);
  
  // Connect to the 'postgres' database first to create the target database
  url.pathname = '/postgres';
  const sql = postgres(url.toString());

  console.log(`Checking if database "${dbName}" exists...`);
  
  try {
    const exists = await sql`SELECT 1 FROM pg_database WHERE datname = ${dbName}`;
    
    if (exists.length === 0) {
      console.log(`Database "${dbName}" does not exist. Creating...`);
      // Can't use parameters for CREATE DATABASE in Postgres
      await sql.unsafe(`CREATE DATABASE ${dbName}`);
      console.log(`Database "${dbName}" created successfully.`);
    } else {
      console.log(`Database "${dbName}" already exists.`);
    }
  } catch (err) {
    console.error('Failed to setup database:', err);
    process.exit(1);
  } finally {
    await sql.end();
  }
}

setup();

import postgres from 'postgres';
import dotenv from 'dotenv';
dotenv.config();

// Connect to default 'postgres' database to create the new one
const sql = postgres('postgresql://localhost:5432/postgres');

async function createDb() {
  try {
    console.log('Checking for database job_discovery...');
    const databases = await sql`SELECT datname FROM pg_database WHERE datname = 'job_discovery'`;
    
    if (databases.length === 0) {
      console.log('Database job_discovery does not exist. Creating...');
      // We need to use a non-parameterized query for CREATE DATABASE
      await sql.unsafe('CREATE DATABASE job_discovery');
      console.log('Database job_discovery created successfully.');
    } else {
      console.log('Database job_discovery already exists.');
    }
  } catch (err) {
    console.error('Failed to create database:', err);
    process.exit(1);
  } finally {
    await sql.end();
  }
}

createDb();

import { createServer, type IncomingMessage, type ServerResponse } from 'http';
import { readFile } from 'fs/promises';
import { join, extname } from 'path';
import { fileURLToPath } from 'url';
import { db } from '../db/index.js';
import {
  candidateProfiles,
  jobListings,
  jobScores,
  applications,
  dailyRuns,
  decisionLogs,
} from '../db/schema.js';
import { eq, desc, sql, and, gte } from 'drizzle-orm';
import { createLogger } from '../utils/logger.js';
import { runPipeline, probeSignal } from '../pipeline/orchestrator.js';
import { initWebSocket } from './websocket.js';

const logger = createLogger('api');

const __dirname = fileURLToPath(new URL('.', import.meta.url));

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function sendJson(res: ServerResponse, data: unknown, status = 200) {
  res.writeHead(status, { 
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(data));
}

function sendError(res: ServerResponse, message: string, status = 500) {
  sendJson(res, { error: message }, status);
}

async function handleApi(req: IncomingMessage, res: ServerResponse, pathname: string) {
  try {
    // GET /api/stats — Dashboard overview stats
    if (pathname === '/api/stats') {
      const totalJobs = await db.select({ count: sql<number>`count(*)` }).from(jobListings);
      const totalApps = await db.select({ count: sql<number>`count(*)` }).from(applications);
      const totalRuns = await db.select({ count: sql<number>`count(*)` }).from(dailyRuns);
      
      const recentRun = await db.select().from(dailyRuns).orderBy(desc(dailyRuns.runStartedAt)).limit(1);
      
      // Last 7 days stats
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const recentRuns = await db.select().from(dailyRuns)
        .where(gte(dailyRuns.runStartedAt, sevenDaysAgo))
        .orderBy(desc(dailyRuns.runStartedAt));

      sendJson(res, {
        totalJobs: totalJobs[0]?.count || 0,
        totalApplications: totalApps[0]?.count || 0,
        totalRuns: totalRuns[0]?.count || 0,
        lastRun: recentRun[0] || null,
        recentRuns,
      });
      return;
    }

    // GET /api/jobs — Job listings with scores
    if (pathname === '/api/jobs') {
      const url = new URL(req.url || '/', `http://localhost`);
      const limit = Math.min(parseInt(url.searchParams.get('limit') || '50'), 100);
      const offset = parseInt(url.searchParams.get('offset') || '0');
      const decision = url.searchParams.get('decision'); // filter by decision type
      const sortBy = url.searchParams.get('sort') || 'score'; // score, date

      let query = db
        .select({
          job: jobListings,
          score: jobScores,
        })
        .from(jobListings)
        .leftJoin(jobScores, eq(jobListings.id, jobScores.jobId))
        .limit(limit)
        .offset(offset);

      if (sortBy === 'score') {
        query = query.orderBy(desc(jobScores.compositeScore)) as typeof query;
      } else {
        query = query.orderBy(desc(jobListings.createdAt)) as typeof query;
      }

      const results = await query;
      
      let filtered = results;
      if (decision) {
        filtered = results.filter((r) => r.score?.decision === decision);
      }

      sendJson(res, { jobs: filtered, total: filtered.length });
      return;
    }

    // GET /api/jobs/:id — Single job detail
    const jobMatch = pathname.match(/^\/api\/jobs\/([a-f0-9-]+)$/);
    if (jobMatch) {
      const jobId = jobMatch[1];
      const [job] = await db.select().from(jobListings).where(eq(jobListings.id, jobId));
      if (!job) { sendError(res, 'Job not found', 404); return; }

      const [score] = await db.select().from(jobScores).where(eq(jobScores.jobId, jobId));
      const [application] = await db.select().from(applications).where(eq(applications.jobId, jobId));
      const decisions = await db.select().from(decisionLogs).where(eq(decisionLogs.jobId, jobId));

      sendJson(res, { job, score, application, decisions });
      return;
    }

    // GET /api/applications — Application tracker
    if (pathname === '/api/applications') {
      const apps = await db
        .select({
          application: applications,
          job: jobListings,
          score: jobScores,
        })
        .from(applications)
        .leftJoin(jobListings, eq(applications.jobId, jobListings.id))
        .leftJoin(jobScores, eq(applications.scoreId, jobScores.id))
        .orderBy(desc(applications.createdAt));

      sendJson(res, { applications: apps });
      return;
    }

    // PATCH /api/applications/:id — Update application status
    if (req.method === 'PATCH' && pathname.match(/^\/api\/applications\/([a-f0-9-]+)$/)) {
      const appId = pathname.match(/^\/api\/applications\/([a-f0-9-]+)$/)![1];
      
      let body = '';
      for await (const chunk of req) body += chunk;
      const data = JSON.parse(body);

      const [updated] = await db.update(applications)
        .set({ 
          status: data.status,
          appliedAt: data.status === 'submitted' ? new Date() : undefined,
          notes: data.notes,
          updatedAt: new Date(),
        })
        .where(eq(applications.id, appId))
        .returning();

      if (!updated) { sendError(res, 'Application not found', 404); return; }
      sendJson(res, { application: updated });
      return;
    }

    // GET /api/profile — Candidate profile
    if (pathname === '/api/profile') {
      const [profile] = await db.select().from(candidateProfiles).limit(1);
      sendJson(res, { profile: profile || null });
      return;
    }

    // PUT /api/profile — Update candidate profile
    if (req.method === 'PUT' && pathname === '/api/profile') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const data = JSON.parse(body);

      const [existing] = await db.select().from(candidateProfiles).limit(1);
      
      if (existing) {
        const [updated] = await db.update(candidateProfiles)
          .set({ ...data, updatedAt: new Date() })
          .where(eq(candidateProfiles.id, existing.id))
          .returning();
        sendJson(res, { profile: updated });
      } else {
        const [created] = await db.insert(candidateProfiles).values(data).returning();
        sendJson(res, { profile: created });
      }
      return;
    }

    // GET /api/runs — Run history
    if (pathname === '/api/runs') {
      const runs = await db.select().from(dailyRuns).orderBy(desc(dailyRuns.runStartedAt)).limit(30);
      sendJson(res, { runs });
      return;
    }

    // POST /api/pipeline/run — Trigger manual sync
    if (req.method === 'POST' && pathname === '/api/pipeline/run') {
      logger.info('Manual pipeline run triggered via API');
      // Run in background so we don't timeout the request if it's long
      runPipeline().catch(err => {
        logger.error('API-triggered pipeline failed', { error: err instanceof Error ? err.message : String(err) });
      });
      sendJson(res, { status: 'triggered', message: 'Discovery pipeline started in background' });
      return;
    }

    // POST /api/discovery/probe — Targeted manual search
    if (req.method === 'POST' && pathname === '/api/discovery/probe') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const { query, location } = JSON.parse(body);

      if (!query) return sendError(res, 'Query is required', 400);

      logger.info(`Manual probe requested for: "${query}" in "${location || 'Anywhere'}"`);
      const results = await probeSignal(query, location || 'India');
      
      sendJson(res, { results });
      return;
    }

    sendError(res, 'Not found', 404);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error(`API error: ${pathname}`, { error: message });
    sendError(res, message);
  }
}

async function serveStaticFile(res: ServerResponse, pathname: string) {
  try {
    let filePath: string;
    if (pathname === '/' || pathname === '/index.html') {
      filePath = join(__dirname, '..', '..', 'dashboard', 'index.html');
    } else {
      filePath = join(__dirname, '..', '..', 'dashboard', pathname);
    }

    const content = await readFile(filePath);
    const ext = extname(filePath);
    const mime = MIME_TYPES[ext] || 'text/plain';

    res.writeHead(200, { 'Content-Type': mime });
    res.end(content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
}

export function startApiServer(port = 3000): void {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://localhost:${port}`);
    const pathname = url.pathname;

    // CORS preflight
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    // API routes
    if (pathname.startsWith('/api/')) {
      await handleApi(req, res, pathname);
      return;
    }

    // Dashboard static files
    await serveStaticFile(res, pathname);
  });

  // Initialize WebSocket
  initWebSocket(server);

  server.listen(port, () => {
    logger.info(`🌐 Dashboard & API running at http://localhost:${port}`);
  });
}

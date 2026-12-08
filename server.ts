import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const SESSION_COOKIE = 'bw_admin';

const SUBMISSION_STATUSES = [
  'New',
  'In Review',
  'Contacted',
  'Contract Sent',
  'Archived',
] as const;

const SUBMISSION_SOURCES = [
  'contact_page',
  'hero_quick_eval',
  'quote_dossier',
] as const;

const CAMPAIGN_PLATFORMS = [
  'TikTok',
  'Instagram Reels',
  'YouTube Shorts',
] as const;

const CAMPAIGN_STATUSES = [
  'Active',
  'Viral Surge',
  'Completed',
  'Draft',
] as const;

interface AdminRecord {
  id: number;
  username: string;
  passwordHash: string;
}

interface SessionRecord {
  adminId: number;
  username: string;
  createdAt: number;
}

interface SubmissionRecord {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  genre: string;
  manuscriptStatus: string;
  source: string;
  status: string;
  submittedAt: string;
  notes: string;
  estimatedBudget: string | null;
  ipAddress: string;
}

interface CampaignRecord {
  numericId: number;
  id: string;
  bookTitle: string;
  creatorHandle: string;
  platform: string;
  videoHook: string;
  viewsCount: number;
  likesCount: number;
  conversionClicks: number;
  campaignStatus: string;
  dateLaunched: string;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, key] = storedHash.split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

const defaultAdminUsername = process.env.ADMIN_USERNAME || 'admin';
const defaultAdminPassword = process.env.ADMIN_PASSWORD || 'Brightwood#2026!';

const admins = new Map<string, AdminRecord>([
  [
    defaultAdminUsername,
    {
      id: 1,
      username: defaultAdminUsername,
      passwordHash: hashPassword(defaultAdminPassword),
    },
  ],
]);

const sessions = new Map<string, SessionRecord>();
const failedAttempts = new Map<string, number[]>();
const submissions = new Map<string, SubmissionRecord>();
const campaigns = new Map<number, CampaignRecord>();
let nextCampaignId = 1;

function seedInitialData(): void {
  const sampleSubmissions: SubmissionRecord[] = [
    {
      id: 'BW-482910',
      fullName: 'Eleanor Vance',
      email: 'eleanor.vance@example.com',
      phone: '+1 (212) 555-0148',
      genre: 'Literary & Commercial Fiction',
      manuscriptStatus: 'Completed Manuscript (80k+ words)',
      source: 'quote_dossier',
      status: 'In Review',
      submittedAt: new Date(Date.now() - 86400_000 * 2).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      notes: 'Strong literary voice; strong fit for flagship hardcover + audiobook imprint.',
      estimatedBudget: '$18,000 - $25,000',
      ipAddress: '127.0.0.1',
    },
    {
      id: 'BW-739204',
      fullName: 'Marcus Sterling',
      email: 'm.sterling@example.com',
      phone: '+1 (415) 555-0192',
      genre: 'Business, Leadership & Tech',
      manuscriptStatus: 'Outline / Concept Stage',
      source: 'hero_quick_eval',
      status: 'New',
      submittedAt: new Date(Date.now() - 3600_000 * 5).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      notes: '',
      estimatedBudget: '$30,000+',
      ipAddress: '127.0.0.1',
    },
  ];
  for (const s of sampleSubmissions) {
    submissions.set(s.id, s);
  }

  const sampleCampaigns: Omit<CampaignRecord, 'numericId' | 'id'>[] = [
    {
      bookTitle: 'The Obsidian Meridian',
      creatorHandle: '@celestialreads',
      platform: 'TikTok',
      videoHook: 'POV: You pick up a dark fantasy with a gold-foiled dust jacket and finish it at 4 AM.',
      viewsCount: 1420000,
      likesCount: 218000,
      conversionClicks: 19400,
      campaignStatus: 'Viral Surge',
      dateLaunched: new Date(Date.now() - 86400_000 * 6).toISOString().slice(0, 10),
    },
    {
      bookTitle: 'Between Smoke and Saltwater',
      creatorHandle: '@literarysalon',
      platform: 'Instagram Reels',
      videoHook: 'Three passages from this memoir that stopped me in my tracks.',
      viewsCount: 485000,
      likesCount: 64200,
      conversionClicks: 5800,
      campaignStatus: 'Active',
      dateLaunched: new Date(Date.now() - 86400_000 * 3).toISOString().slice(0, 10),
    },
  ];
  for (const c of sampleCampaigns) {
    const idNum = nextCampaignId++;
    campaigns.set(idNum, { ...c, numericId: idNum, id: `btc-${idNum}` });
  }
}

seedInitialData();

function setApiHeaders(res: Response): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function jsonOut(res: Response, data: unknown, code = 200): void {
  setApiHeaders(res);
  res.status(code).json(data);
}

function fail(res: Response, message: string, code = 400): void {
  jsonOut(res, { ok: false, error: message }, code);
}

function strField(src: Record<string, unknown>, key: string, max: number, def = ''): string {
  const v = src[key];
  if (v === undefined || v === null) return def;
  if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') {
    return def;
  }
  return String(v).trim().slice(0, max);
}

function getSession(req: Request): SessionRecord | null {
  const token = req.cookies?.[SESSION_COOKIE];
  if (typeof token !== 'string' || !token) return null;
  return sessions.get(token) ?? null;
}

function isAdmin(req: Request): boolean {
  return getSession(req) !== null;
}

function requireAdmin(req: Request, res: Response): SessionRecord | null {
  const session = getSession(req);
  if (!session) {
    fail(res, 'Not authorized. Please log in again.', 401);
    return null;
  }
  return session;
}

function isSecureRequest(req: Request): boolean {
  return req.secure || req.get('x-forwarded-proto') === 'https';
}

function requireJsonBody(req: Request, res: Response): Record<string, unknown> | null {
  const contentType = req.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    fail(res, 'Content-Type must be application/json', 415);
    return null;
  }
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    fail(res, 'Invalid JSON body', 400);
    return null;
  }
  return req.body as Record<string, unknown>;
}

function toPublicSubmission(s: SubmissionRecord) {
  return {
    id: s.id,
    fullName: s.fullName,
    email: s.email,
    phone: s.phone,
    genre: s.genre,
    manuscriptStatus: s.manuscriptStatus,
    source: s.source,
    status: s.status,
    submittedAt: s.submittedAt,
    notes: s.notes,
    estimatedBudget: s.estimatedBudget,
  };
}

function toPublicCampaign(c: CampaignRecord) {
  return {
    id: c.id,
    bookTitle: c.bookTitle,
    creatorHandle: c.creatorHandle,
    platform: c.platform,
    videoHook: c.videoHook,
    viewsCount: c.viewsCount,
    likesCount: c.likesCount,
    conversionClicks: c.conversionClicks,
    campaignStatus: c.campaignStatus,
    dateLaunched: c.dateLaunched,
  };
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

const app = express();
app.set('trust proxy', 1);
app.use(cookieParser());
app.use(express.json({ limit: '1mb' }));

// Handle malformed JSON bodies with API-formatted error
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
    if (req.path.startsWith('/api/')) {
      fail(res, 'Invalid JSON body', 400);
      return;
    }
  }
  next(err);
});

// GET /api/health.php
app.get('/api/health.php', (_req, res) => {
  jsonOut(res, {
    ok: true,
    database: 'connected',
    missingTables: [],
    hint: null,
  });
});

// /api/auth.php
app.all('/api/auth.php', (req, res) => {
  if (req.method === 'GET') {
    const session = getSession(req);
    jsonOut(res, {
      ok: true,
      loggedIn: session !== null,
      username: session?.username ?? null,
    });
    return;
  }

  if (req.method !== 'POST') {
    fail(res, 'Method not allowed', 405);
    return;
  }

  const body = requireJsonBody(req, res);
  if (!body) return;

  const action = strField(body, 'action', 32);

  if (action === 'login') {
    const username = strField(body, 'username', 64);
    const password = typeof body.password === 'string' ? body.password : '';
    const clientKey = req.ip || 'unknown';
    const now = Date.now();
    const recentFails = (failedAttempts.get(clientKey) ?? []).filter(
      (t) => t > now - 900_000
    );
    failedAttempts.set(clientKey, recentFails);

    if (recentFails.length >= 8) {
      fail(res, 'Too many failed attempts. Please wait 15 minutes.', 429);
      return;
    }

    const admin = admins.get(username);
    if (!admin || !verifyPassword(password, admin.passwordHash)) {
      recentFails.push(now);
      failedAttempts.set(clientKey, recentFails);
      fail(
        res,
        'Invalid credentials. Please verify your administrative access details.',
        401
      );
      return;
    }

    const existingToken = req.cookies?.[SESSION_COOKIE];
    if (typeof existingToken === 'string' && existingToken) {
      sessions.delete(existingToken);
    }

    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, {
      adminId: admin.id,
      username: admin.username,
      createdAt: now,
    });
    failedAttempts.delete(clientKey);

    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: isSecureRequest(req),
    });

    jsonOut(res, { ok: true, loggedIn: true, username: admin.username });
    return;
  }

  if (action === 'logout') {
    const token = req.cookies?.[SESSION_COOKIE];
    if (typeof token === 'string' && token) {
      sessions.delete(token);
    }
    res.clearCookie(SESSION_COOKIE, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: isSecureRequest(req),
    });
    jsonOut(res, { ok: true, loggedIn: false });
    return;
  }

  if (action === 'change_password') {
    const session = requireAdmin(req, res);
    if (!session) return;

    const currentPassword =
      typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword =
      typeof body.newPassword === 'string' ? body.newPassword : '';

    if (newPassword.length < 8) {
      fail(res, 'New password must be at least 8 characters.');
      return;
    }

    const admin = admins.get(session.username);
    if (!admin || !verifyPassword(currentPassword, admin.passwordHash)) {
      fail(res, 'Current password is incorrect.', 403);
      return;
    }

    admin.passwordHash = hashPassword(newPassword);
    jsonOut(res, { ok: true });
    return;
  }

  fail(res, 'Unknown action');
});

// /api/submissions.php
app.all('/api/submissions.php', (req, res) => {
  if (req.method === 'GET') {
    if (!requireAdmin(req, res)) return;
    const rows = Array.from(submissions.values())
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))
      .map(toPublicSubmission);
    jsonOut(res, { ok: true, data: rows });
    return;
  }

  if (req.method !== 'POST') {
    fail(res, 'Method not allowed', 405);
    return;
  }

  const body = requireJsonBody(req, res);
  if (!body) return;

  const action = strField(body, 'action', 32);

  if (action === 'create') {
    if (strField(body, 'website', 200) !== '') {
      jsonOut(res, { ok: true, data: { id: 'BW-000000' } });
      return;
    }

    const fullName = strField(body, 'fullName', 190);
    const email = strField(body, 'email', 190);
    if (!fullName || !isValidEmail(email)) {
      fail(res, 'Please enter your full name and a valid email address.');
      return;
    }

    let source = strField(body, 'source', 32, 'contact_page');
    if (!(SUBMISSION_SOURCES as readonly string[]).includes(source)) {
      source = 'contact_page';
    }

    const ip = (req.ip || '').slice(0, 45);
    if (!isAdmin(req) && ip) {
      const oneHourAgo = Date.now() - 3600_000;
      const recentCount = Array.from(submissions.values()).filter(
        (s) => s.ipAddress === ip && Date.parse(s.submittedAt) > oneHourAgo
      ).length;
      if (recentCount >= 15) {
        fail(
          res,
          'Too many submissions from your connection. Please try again later.',
          429
        );
        return;
      }
    }

    let id = '';
    for (let i = 0; i < 6; i++) {
      const candidate = `BW-${crypto.randomInt(100000, 1000000)}`;
      if (!submissions.has(candidate)) {
        id = candidate;
        break;
      }
    }
    if (!id) {
      fail(res, 'Could not save your submission. Please try again.', 500);
      return;
    }

    const budget = strField(body, 'estimatedBudget', 64);
    const record: SubmissionRecord = {
      id,
      fullName,
      email,
      phone: strField(body, 'phone', 64),
      genre: strField(body, 'genre', 120),
      manuscriptStatus: strField(body, 'manuscriptStatus', 190),
      source,
      status: 'New',
      submittedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      notes: strField(body, 'notes', 5000),
      estimatedBudget: budget === '' ? null : budget,
      ipAddress: ip,
    };
    submissions.set(record.id, record);
    jsonOut(res, { ok: true, data: toPublicSubmission(record) }, 201);
    return;
  }

  if (action === 'update') {
    if (!requireAdmin(req, res)) return;
    const id = strField(body, 'id', 16);
    const existing = submissions.get(id);

    let hasChange = false;
    let nextStatus = existing?.status;
    let nextNotes = existing?.notes;

    if (Object.prototype.hasOwnProperty.call(body, 'status')) {
      const status = strField(body, 'status', 32);
      if (!(SUBMISSION_STATUSES as readonly string[]).includes(status)) {
        fail(res, 'Invalid status');
        return;
      }
      nextStatus = status;
      hasChange = true;
    }

    if (Object.prototype.hasOwnProperty.call(body, 'notes')) {
      nextNotes = strField(body, 'notes', 5000);
      hasChange = true;
    }

    if (!hasChange) {
      fail(res, 'Nothing to update');
      return;
    }

    if (!existing) {
      fail(res, 'Submission not found', 404);
      return;
    }

    if (nextStatus !== undefined) existing.status = nextStatus;
    if (nextNotes !== undefined) existing.notes = nextNotes;

    jsonOut(res, { ok: true, data: toPublicSubmission(existing) });
    return;
  }

  if (action === 'delete') {
    if (!requireAdmin(req, res)) return;
    const id = strField(body, 'id', 16);
    submissions.delete(id);
    jsonOut(res, { ok: true });
    return;
  }

  fail(res, 'Unknown action');
});

// /api/campaigns.php
app.all('/api/campaigns.php', (req, res) => {
  if (!requireAdmin(req, res)) return;

  if (req.method === 'GET') {
    const rows = Array.from(campaigns.values())
      .sort((a, b) => {
        const dateCmp = b.dateLaunched.localeCompare(a.dateLaunched);
        return dateCmp !== 0 ? dateCmp : b.numericId - a.numericId;
      })
      .map(toPublicCampaign);
    jsonOut(res, { ok: true, data: rows });
    return;
  }

  if (req.method !== 'POST') {
    fail(res, 'Method not allowed', 405);
    return;
  }

  const body = requireJsonBody(req, res);
  if (!body) return;

  const action = strField(body, 'action', 32);

  if (action === 'create') {
    const bookTitle = strField(body, 'bookTitle', 190);
    const creatorHandle = strField(body, 'creatorHandle', 120);
    if (!bookTitle || !creatorHandle) {
      fail(res, 'Book title and creator handle are required.');
      return;
    }

    let platform = strField(body, 'platform', 32, 'TikTok');
    if (!(CAMPAIGN_PLATFORMS as readonly string[]).includes(platform)) {
      platform = 'TikTok';
    }

    let campaignStatus = strField(body, 'campaignStatus', 32, 'Active');
    if (!(CAMPAIGN_STATUSES as readonly string[]).includes(campaignStatus)) {
      campaignStatus = 'Active';
    }

    let dateLaunched = strField(body, 'dateLaunched', 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateLaunched)) {
      dateLaunched = new Date().toISOString().slice(0, 10);
    }

    const numericId = nextCampaignId++;
    const record: CampaignRecord = {
      numericId,
      id: `btc-${numericId}`,
      bookTitle,
      creatorHandle,
      platform,
      videoHook: strField(body, 'videoHook', 2000),
      viewsCount: Math.max(0, Number.parseInt(String(body.viewsCount ?? 0), 10) || 0),
      likesCount: Math.max(0, Number.parseInt(String(body.likesCount ?? 0), 10) || 0),
      conversionClicks: Math.max(
        0,
        Number.parseInt(String(body.conversionClicks ?? 0), 10) || 0
      ),
      campaignStatus,
      dateLaunched,
    };
    campaigns.set(numericId, record);
    jsonOut(res, { ok: true, data: toPublicCampaign(record) }, 201);
    return;
  }

  if (action === 'delete') {
    const rawId = strField(body, 'id', 32);
    const numericId = Number.parseInt(rawId.replace(/\D/g, ''), 10);
    if (!Number.isNaN(numericId)) {
      campaigns.delete(numericId);
    }
    jsonOut(res, { ok: true });
    return;
  }

  fail(res, 'Unknown action');
});

// Return 404 JSON for any unknown /api/* path
app.use('/api', (_req, res) => {
  fail(res, 'API endpoint not found', 404);
});

// Resolve static root whether running from project root (tsx) or dist/ (compiled)
const staticRoot = fs.existsSync(path.join(__dirname, 'index.html'))
  ? __dirname
  : path.resolve(__dirname, '..');

// Serve static built frontend assets
app.use('/assets', express.static(path.join(staticRoot, 'assets')));

// SPA fallback to prebuilt index.html
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    next();
    return;
  }
  res.sendFile(path.join(staticRoot, 'index.html'));
});

if (!process.env.VERCEL) {
  app.listen(PORT, HOST, () => {
    console.log(`Brightwood Publishers server listening on http://${HOST}:${PORT}`);
  });
}

export default app;

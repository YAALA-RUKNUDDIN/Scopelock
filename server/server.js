/**
 * ScopeLock — Production HTTP Server & REST API Router
 * Zero external dependencies — built purely on Node.js 22 standard library.
 */

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeScope } from './analyzer.js';
import {
  ROOT_DIR,
  DEMO_USER_EMAIL,
  initDb,
  hashPassword,
  verifyPassword,
  generateToken,
  computeApprovalHash,
  sanitizeUser,
  formatProjectSummary,
  formatChangeOrder,
  formatAuditLog,
  getProjectWithDetails,
  logAudit,
} from './db.js';
import { createGmailDraft } from './gmail-bridge.js';

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB
const SESSION_COOKIE = 'scopelock_session';
const SESSION_TTL_DAYS = 7;

function getSessionSigningSecret() {
  return process.env.SCOPELOCK_SESSION_SECRET || 'scopelock-vercel-demo-signing-key-v1';
}

function signServerlessToken(email, expiresAtMs) {
  const payload = Buffer.from(JSON.stringify({ email, exp: expiresAtMs })).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSigningSecret()).update(payload).digest('base64url');
  return `sl_v1.${payload}.${sig}`;
}

function verifyServerlessToken(token) {
  if (typeof token !== 'string' || !token.startsWith('sl_v1.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payload, sig] = parts;
  if (!payload || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', getSessionSigningSecret()).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.email !== 'string' || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return parsed.email;
  } catch {
    return null;
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const VALID_PROJECT_STATUSES = new Set(['draft', 'active', 'at_risk', 'completed', 'archived']);
const VALID_CO_STATUSES = new Set(['draft', 'pending', 'approved', 'declined']);

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  setSecurityHeaders(res);
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { error: message });
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function buildSessionCookie(token, maxAgeSeconds, req) {
  const isSecure = Boolean(process.env.VERCEL || req?.headers?.['x-forwarded-proto'] === 'https');
  const secureFlag = isSecure ? '; Secure' : '';
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secureFlag}`;
}

function parseJsonObjectString(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const err = new Error('Invalid JSON request body.');
    err.statusCode = 400;
    throw err;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const err = new Error('JSON body must be an object.');
    err.statusCode = 400;
    throw err;
  }
  return parsed;
}

function readJsonBody(req) {
  if (req.body !== undefined) {
    try {
      if (typeof req.body === 'string') {
        return Promise.resolve(parseJsonObjectString(req.body));
      }
      if (Buffer.isBuffer(req.body)) {
        return Promise.resolve(parseJsonObjectString(req.body.toString('utf8')));
      }
      if (req.body !== null && typeof req.body === 'object' && !Array.isArray(req.body)) {
        return Promise.resolve(req.body);
      }
      const err = new Error('JSON body must be an object.');
      err.statusCode = 400;
      return Promise.reject(err);
    } catch (err) {
      return Promise.reject(err);
    }
  }

  if (req.readableEnded) {
    return Promise.resolve({});
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        settled = true;
        const err = new Error('Request payload exceeds 1MB limit.');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(parseJsonObjectString(raw));
      } catch (err) {
        reject(err);
      }
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function csvEscape(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildProjectCsv(project, analysis) {
  const lines = [];
  lines.push(['Section', 'Item / Code', 'Title / Field', 'Status / Metric', 'Amount / Hours', 'Details / Hash'].map(csvEscape).join(','));

  // Project Overview
  lines.push(['Project', `PRJ-${project.id}`, project.title, project.status, `${project.baseFee} ${project.currency}`, `Client: ${project.clientName} (${project.clientEmail})`].map(csvEscape).join(','));
  lines.push(['Scope Clarity', `Grade ${analysis.grade}`, 'Clarity Score', analysis.riskLevel, `${analysis.score}/100`, analysis.summary].map(csvEscape).join(','));
  lines.push(['Hours', 'Budget', 'Logged vs Budgeted', project.burnStatus, `${project.loggedHours}/${project.budgetedHours} hrs (${project.hoursUtilizationPct}%)`, `Rate: ${project.hourlyRate} ${project.currency}/hr`].map(csvEscape).join(','));
  lines.push(['Financials', 'Total', 'Total Contract Value', 'active', `${project.totalContractValue} ${project.currency}`, `Base: ${project.baseFee}, Approved COs: ${project.approvedCoTotal}, Pending COs: ${project.pendingCoTotal}`].map(csvEscape).join(','));

  // Deliverables
  for (const d of project.deliverables || []) {
    lines.push(['Deliverable', `DEL-${d.id}`, d.title, d.status, d.dueDate || '', d.description].map(csvEscape).join(','));
  }

  // Exclusions
  for (const e of project.exclusions || []) {
    lines.push(['Exclusion', `EXC-${e.id}`, 'Out of Scope', 'excluded', '', e.item].map(csvEscape).join(','));
  }

  // Milestones
  for (const m of project.milestones || []) {
    lines.push(['Milestone', `MS-${m.id}`, m.title, m.status, `${m.amount} ${project.currency} (${m.percentage}%)`, m.dueDate || ''].map(csvEscape).join(','));
  }

  // Change Orders
  for (const co of project.changeOrders || []) {
    const detail = co.approvalHash
      ? `Signed by ${co.signerName || 'Client'} at ${co.decidedAt || ''} | SHA-256: ${co.approvalHash}`
      : `Portal: ${co.portalUrl} | ${co.rationale || co.description}`;
    lines.push(
      ['Change Order', co.code, co.title, co.status, `+${co.impactFee} ${project.currency} (${co.impactHours} hrs, +${co.impactDays}d)`, detail]
        .map(csvEscape)
        .join(',')
    );
  }

  return `${lines.join('\r\n')}\r\n`;
}

function createSession(db, userId, email = null) {
  const expiresAtMs = Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;
  const token =
    process.env.VERCEL && email ? signServerlessToken(email, expiresAtMs) : generateToken('sl_sess', 24);
  const expiresAt = new Date(expiresAtMs).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expiresAt);
  return { token, expiresAt, maxAgeSeconds: SESSION_TTL_DAYS * 24 * 60 * 60 };
}

function resolveTokenUser(db, token, revokedTokens = null) {
  if (!token) return null;
  const bySession = db
    .prepare(
      `SELECT u.* FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > ?`
    )
    .get(token, new Date().toISOString());
  if (bySession) return { user: bySession, sessionToken: token };

  if (process.env.VERCEL && token.startsWith('sl_v1.') && (!revokedTokens || !revokedTokens.has(token))) {
    const email = verifyServerlessToken(token);
    if (email) {
      const byEmail = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      if (byEmail) return { user: byEmail, sessionToken: token };
    }
  }
  return null;
}

function getAuthenticatedUser(db, req, revokedTokens = null) {
  // 1. Check Authorization: Bearer <token-or-api-key>
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) {
      const resolved = resolveTokenUser(db, bearer, revokedTokens);
      if (resolved) return resolved;

      const byApiKey = db.prepare('SELECT * FROM users WHERE api_key = ?').get(bearer);
      if (byApiKey) return { user: byApiKey, sessionToken: null };
    }
  }

  // 2. Check X-API-Key header
  const apiKeyHeader = req.headers['x-api-key'];
  if (typeof apiKeyHeader === 'string' && apiKeyHeader.trim()) {
    const byApiKey = db.prepare('SELECT * FROM users WHERE api_key = ?').get(apiKeyHeader.trim());
    if (byApiKey) return { user: byApiKey, sessionToken: null };
  }

  // 3. Check session cookie
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE];
  if (cookieToken) {
    const resolved = resolveTokenUser(db, cookieToken, revokedTokens);
    if (resolved) return resolved;
  }

  return null;
}

function getProjectStatsMap(db, userId) {
  const rows = db
    .prepare(
      `SELECT
        p.id AS project_id,
        (SELECT COUNT(*) FROM deliverables d WHERE d.project_id = p.id) AS deliverables_count,
        (SELECT COUNT(*) FROM exclusions e WHERE e.project_id = p.id) AS exclusions_count,
        (SELECT COUNT(*) FROM milestones m WHERE m.project_id = p.id) AS milestones_count,
        (SELECT COUNT(*) FROM change_orders c WHERE c.project_id = p.id) AS change_orders_count,
        (SELECT COUNT(*) FROM change_orders c WHERE c.project_id = p.id AND c.status = 'pending') AS pending_co_count,
        (SELECT COALESCE(SUM(c.impact_fee), 0) FROM change_orders c WHERE c.project_id = p.id AND c.status = 'approved') AS approved_co_total,
        (SELECT COALESCE(SUM(c.impact_fee), 0) FROM change_orders c WHERE c.project_id = p.id AND c.status = 'pending') AS pending_co_total
      FROM projects p
      WHERE p.user_id = ?`
    )
    .all(userId);

  const map = new Map();
  for (const r of rows) {
    map.set(r.project_id, {
      deliverablesCount: r.deliverables_count,
      exclusionsCount: r.exclusions_count,
      milestonesCount: r.milestones_count,
      changeOrdersCount: r.change_orders_count,
      pendingChangeOrdersCount: r.pending_co_count,
      approvedCoTotal: r.approved_co_total,
      pendingCoTotal: r.pending_co_total,
    });
  }
  return map;
}

function serveStaticFile(req, res, pathname, publicDir) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendError(res, 405, 'Method not allowed.');
    return;
  }

  const normalizedPublic = path.resolve(publicDir);
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    sendError(res, 400, 'Malformed URL path.');
    return;
  }

  // Strip leading slash and prevent path traversal
  const relPath = decodedPath.replace(/^\/+/, '');
  const candidate = path.resolve(normalizedPublic, relPath || 'index.html');

  if (!candidate.startsWith(normalizedPublic + path.sep) && candidate !== normalizedPublic) {
    sendError(res, 403, 'Forbidden.');
    return;
  }

  let fileToServe = null;
  if (relPath && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    fileToServe = candidate;
  } else {
    const ext = path.extname(relPath);
    if (!ext) {
      // SPA fallback for `/`, `/portal/:token`, `/projects/:id`, etc.
      const indexFile = path.join(normalizedPublic, 'index.html');
      if (fs.existsSync(indexFile) && fs.statSync(indexFile).isFile()) {
        fileToServe = indexFile;
      }
    }
  }

  if (!fileToServe) {
    setSecurityHeaders(res);
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const ext = path.extname(fileToServe).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const content = fs.readFileSync(fileToServe);

  setSecurityHeaders(res);
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': content.length,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
  });
  if (req.method === 'HEAD') {
    res.end();
  } else {
    res.end(content);
  }
}

/**
 * Creates a configured ScopeLock request handler `(req, res) => Promise<void>` and SQLite connection.
 * Can be mounted directly as a Vercel serverless handler or wrapped with `http.createServer`.
 *
 * @param {object} [options]
 * @param {string} [options.dbPath] - Optional SQLite database file path (or `:memory:`)
 * @param {string} [options.publicDir] - Optional directory for static frontend assets
 */
export function createAppHandler({ dbPath, publicDir = path.join(ROOT_DIR, 'public') } = {}) {
  const db = initDb(dbPath);
  const revokedTokens = new Set();

  const handler = async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      let pathname = url.pathname;
      if ((pathname === '/api/index' || pathname === '/api/index.js') && url.searchParams.has('__scopelock_path')) {
        const rewritten = url.searchParams.get('__scopelock_path') || '';
        pathname = `/api/${rewritten.replace(/^\/+/, '')}`;
        url.searchParams.delete('__scopelock_path');
      }
      const method = (req.method || 'GET').toUpperCase();

      // =====================================================================
      // NON-API STATIC / SPA ROUTES
      // =====================================================================
      if (!pathname.startsWith('/api/')) {
        serveStaticFile(req, res, pathname, publicDir);
        return;
      }

      // =====================================================================
      // HEALTH CHECK
      // =====================================================================
      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          status: 'healthy',
          service: 'scopelock',
          version: '1.0.0',
          timestamp: new Date().toISOString(),
        });
        return;
      }

      // =====================================================================
      // PUBLIC SCOPE CLARITY ANALYZER (works authenticated or unauthenticated)
      // =====================================================================
      if (method === 'POST' && pathname === '/api/analyze') {
        const body = await readJsonBody(req);
        const text = typeof body.text === 'string' ? body.text : typeof body.sowText === 'string' ? body.sowText : '';
        const analysis = analyzeScope({
          text,
          revisionCap: body.revisionCap ?? body.revision_cap ?? null,
          hasExclusions: Boolean(body.hasExclusions ?? body.has_exclusions ?? false),
          hasPaymentSchedule: Boolean(body.hasPaymentSchedule ?? body.has_payment_schedule ?? false),
          hasChangeRate: Boolean(body.hasChangeRate ?? body.has_change_rate ?? false),
        });
        sendJson(res, 200, analysis);
        return;
      }

      // =====================================================================
      // AUTHENTICATION ENDPOINTS
      // =====================================================================
      if (method === 'POST' && pathname === '/api/auth/register') {
        const body = await readJsonBody(req);
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const agencyName = typeof body.agencyName === 'string' ? body.agencyName.trim() : '';
        const hourlyRate = Number(body.hourlyRate ?? 150);
        const currency = typeof body.currency === 'string' && body.currency.trim() ? body.currency.trim().toUpperCase() : 'USD';

        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          sendError(res, 400, 'Please provide a valid email address.');
          return;
        }
        if (password.length < 8) {
          sendError(res, 400, 'Password must be at least 8 characters.');
          return;
        }
        if (!name) {
          sendError(res, 400, 'Name is required.');
          return;
        }
        if (!Number.isFinite(hourlyRate) || hourlyRate < 0) {
          sendError(res, 400, 'Hourly rate must be a non-negative number.');
          return;
        }

        const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
        if (existing) {
          sendError(res, 409, 'An account with this email already exists.');
          return;
        }

        const apiKey = generateToken('sl_live', 18);
        const result = db
          .prepare(
            `INSERT INTO users (email, password_hash, name, agency_name, hourly_rate, currency, api_key)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(email, hashPassword(password), name, agencyName || `${name} Studio`, hourlyRate, currency, apiKey);

        const user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(result.lastInsertRowid));
        const session = createSession(db, user.id, user.email);

        sendJson(
          res,
          201,
          { user: sanitizeUser(user), token: session.token },
          { 'Set-Cookie': buildSessionCookie(session.token, session.maxAgeSeconds, req) }
        );
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJsonBody(req);
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const password = typeof body.password === 'string' ? body.password : '';

        if (!email || !password) {
          sendError(res, 400, 'Email and password are required.');
          return;
        }

        const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
        if (!user || !verifyPassword(password, user.password_hash)) {
          sendError(res, 401, 'Invalid email or password.');
          return;
        }

        const session = createSession(db, user.id, user.email);
        sendJson(
          res,
          200,
          { user: sanitizeUser(user), token: session.token },
          { 'Set-Cookie': buildSessionCookie(session.token, session.maxAgeSeconds, req) }
        );
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/demo') {
        const demoUser = db.prepare('SELECT * FROM users WHERE email = ?').get(DEMO_USER_EMAIL);
        if (!demoUser) {
          sendError(res, 404, 'Demo account is not available.');
          return;
        }
        const session = createSession(db, demoUser.id, demoUser.email);
        sendJson(
          res,
          200,
          { user: sanitizeUser(demoUser), token: session.token },
          { 'Set-Cookie': buildSessionCookie(session.token, session.maxAgeSeconds, req) }
        );
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/logout') {
        const auth = getAuthenticatedUser(db, req, revokedTokens);
        if (auth && auth.sessionToken) {
          db.prepare('DELETE FROM sessions WHERE token = ?').run(auth.sessionToken);
          revokedTokens.add(auth.sessionToken);
        }
        sendJson(
          res,
          200,
          { ok: true },
          { 'Set-Cookie': buildSessionCookie('', 0, req) }
        );
        return;
      }

      if (method === 'GET' && pathname === '/api/auth/me') {
        const auth = getAuthenticatedUser(db, req, revokedTokens);
        if (!auth) {
          sendError(res, 401, 'Authentication required.');
          return;
        }
        sendJson(res, 200, { user: sanitizeUser(auth.user) });
        return;
      }

      if (method === 'GET' && pathname === '/api/auth/session') {
        const auth = getAuthenticatedUser(db, req, revokedTokens);
        sendJson(res, 200, {
          authenticated: Boolean(auth),
          user: auth ? sanitizeUser(auth.user) : null,
        });
        return;
      }

      // =====================================================================
      // PUBLIC CLIENT APPROVAL PORTAL ENDPOINTS
      // =====================================================================
      const portalGetMatch = pathname.match(/^\/api\/portal\/([^/]+)$/);
      if (method === 'GET' && portalGetMatch) {
        const token = decodeURIComponent(portalGetMatch[1]);
        const coRow = db.prepare('SELECT * FROM change_orders WHERE portal_token = ?').get(token);
        if (!coRow) {
          sendError(res, 404, 'Approval portal link not found or expired.');
          return;
        }

        const projectRow = db.prepare('SELECT * FROM projects WHERE id = ?').get(coRow.project_id);
        if (!projectRow) {
          sendError(res, 404, 'Associated engagement not found.');
          return;
        }
        const agencyRow = db.prepare('SELECT name, agency_name, email FROM users WHERE id = ?').get(projectRow.user_id);

        const prevApproved = db
          .prepare(
            `SELECT COALESCE(SUM(impact_fee), 0) AS total
             FROM change_orders
             WHERE project_id = ? AND status = 'approved' AND id != ?`
          )
          .get(projectRow.id, coRow.id);

        const auditLogs = db
          .prepare('SELECT * FROM audit_logs WHERE change_order_id = ? ORDER BY id DESC LIMIT 15')
          .all(coRow.id)
          .map(formatAuditLog);

        const prevApprovedTotal = Number(prevApproved?.total || 0);
        const thisFee = Number(coRow.impact_fee || 0);

        sendJson(res, 200, {
          changeOrder: formatChangeOrder(coRow),
          project: {
            id: projectRow.id,
            title: projectRow.title,
            clientName: projectRow.client_name,
            clientEmail: projectRow.client_email,
            clientCompany: projectRow.client_company,
            status: projectRow.status,
            baseFee: projectRow.base_fee,
            currency: projectRow.currency,
            hourlyRate: projectRow.hourly_rate,
            budgetedHours: projectRow.budgeted_hours,
            loggedHours: projectRow.logged_hours,
            revisionCap: projectRow.revision_cap,
            clarityScore: projectRow.clarity_score,
            clarityGrade: projectRow.clarity_grade,
          },
          agency: agencyRow
            ? {
                name: agencyRow.name,
                agencyName: agencyRow.agency_name,
                email: agencyRow.email,
              }
            : null,
          summary: {
            originalContractValue: Number(projectRow.base_fee || 0),
            previouslyApprovedChangeOrders: prevApprovedTotal,
            thisChangeOrderFee: thisFee,
            newProjectedTotal: Number(projectRow.base_fee || 0) + prevApprovedTotal + (coRow.status === 'declined' ? 0 : thisFee),
          },
          auditLogs,
        });
        return;
      }

      const portalRespondMatch = pathname.match(/^\/api\/portal\/([^/]+)\/respond$/);
      if (method === 'POST' && portalRespondMatch) {
        const token = decodeURIComponent(portalRespondMatch[1]);
        const coRow = db.prepare('SELECT * FROM change_orders WHERE portal_token = ?').get(token);
        if (!coRow) {
          sendError(res, 404, 'Approval portal link not found or expired.');
          return;
        }

        if (coRow.status === 'approved' || coRow.status === 'declined') {
          sendError(res, 409, `This change order has already been ${coRow.status}.`);
          return;
        }

        const body = await readJsonBody(req);
        const decision = typeof body.decision === 'string' ? body.decision.trim().toLowerCase() : '';
        const signerName = typeof body.signerName === 'string' ? body.signerName.trim() : '';
        const signerEmail = typeof body.signerEmail === 'string' ? body.signerEmail.trim().toLowerCase() : '';
        const signerTitle = typeof body.signerTitle === 'string' ? body.signerTitle.trim() : '';
        const comment = typeof body.comment === 'string' ? body.comment.trim() : '';

        if (decision !== 'approved' && decision !== 'declined') {
          sendError(res, 400, 'Decision must be either "approved" or "declined".');
          return;
        }
        if (!signerName) {
          sendError(res, 400, 'Signer full name ("signerName") is required to execute digital sign-off.');
          return;
        }

        const projectRow = db.prepare('SELECT * FROM projects WHERE id = ?').get(coRow.project_id);
        const resolvedEmail = signerEmail || (projectRow ? projectRow.client_email : '');
        const decidedAt = new Date().toISOString();

        const approvalHash = computeApprovalHash({
          changeOrderId: coRow.id,
          code: coRow.code,
          projectId: coRow.project_id,
          title: coRow.title,
          impactFee: coRow.impact_fee,
          impactHours: coRow.impact_hours,
          decision,
          signerName,
          signerEmail: resolvedEmail,
          decidedAt,
        });

        db.prepare(
          `UPDATE change_orders
           SET status = ?, signer_name = ?, signer_email = ?, signer_title = ?,
               decision_comment = ?, decided_at = ?, approval_hash = ?, updated_at = datetime('now')
           WHERE id = ?`
        ).run(decision, signerName, resolvedEmail, signerTitle, comment, decidedAt, approvalHash, coRow.id);

        logAudit(db, {
          userId: projectRow ? projectRow.user_id : null,
          projectId: coRow.project_id,
          changeOrderId: coRow.id,
          actor: signerName,
          action: decision === 'approved' ? 'change_order.client_approved' : 'change_order.client_declined',
          details: {
            code: coRow.code,
            decision,
            signerName,
            signerEmail: resolvedEmail,
            signerTitle,
            comment,
            impactFee: coRow.impact_fee,
            approvalHash,
            decidedAt,
          },
        });

        const updatedCo = db.prepare('SELECT * FROM change_orders WHERE id = ?').get(coRow.id);
        sendJson(res, 200, {
          ok: true,
          changeOrder: formatChangeOrder(updatedCo),
          approvalHash,
          decidedAt,
        });
        return;
      }

      // =====================================================================
      // ALL REMAINING /api/* ENDPOINTS REQUIRE AUTHENTICATION
      // =====================================================================
      const auth = getAuthenticatedUser(db, req, revokedTokens);
      if (!auth) {
        sendError(res, 401, 'Authentication required.');
        return;
      }
      const currentUser = auth.user;

      // =====================================================================
      // DASHBOARD AGGREGATE
      // =====================================================================
      if (method === 'GET' && pathname === '/api/dashboard') {
        const projectRows = db
          .prepare('SELECT * FROM projects WHERE user_id = ? ORDER BY updated_at DESC, id DESC')
          .all(currentUser.id);
        const statsMap = getProjectStatsMap(db, currentUser.id);
        const projects = projectRows.map((row) => formatProjectSummary(row, statsMap.get(row.id)));

        const pendingCoRows = db
          .prepare(
            `SELECT c.*, p.title AS project_title, p.client_name, p.client_email, p.currency
             FROM change_orders c
             JOIN projects p ON p.id = c.project_id
             WHERE p.user_id = ? AND c.status = 'pending'
             ORDER BY c.created_at DESC, c.id DESC`
          )
          .all(currentUser.id);

        const pendingChangeOrders = pendingCoRows.map((row) => ({
          ...formatChangeOrder(row),
          projectTitle: row.project_title,
          clientName: row.client_name,
          clientEmail: row.client_email,
          currency: row.currency,
        }));

        const approvedCoAgg = db
          .prepare(
            `SELECT COUNT(*) AS count, COALESCE(SUM(c.impact_fee), 0) AS total
             FROM change_orders c
             JOIN projects p ON p.id = c.project_id
             WHERE p.user_id = ? AND c.status = 'approved'`
          )
          .get(currentUser.id);

        const recentAuditLogs = db
          .prepare(
            `SELECT a.*
             FROM audit_logs a
             LEFT JOIN projects p ON p.id = a.project_id
             WHERE a.user_id = ? OR p.user_id = ?
             ORDER BY a.id DESC
             LIMIT 15`
          )
          .all(currentUser.id, currentUser.id)
          .map(formatAuditLog);

        const totalContractValue = projects.reduce((s, p) => s + Number(p.baseFee || 0), 0);
        const approvedChangeOrderRevenue = Number(approvedCoAgg?.total || 0);
        const pendingChangeOrderRevenue = pendingChangeOrders.reduce((s, c) => s + Number(c.impactFee || 0), 0);
        const totalBudgetedHours = projects.reduce((s, p) => s + Number(p.budgetedHours || 0), 0);
        const totalLoggedHours = projects.reduce((s, p) => s + Number(p.loggedHours || 0), 0);
        const averageClarityScore =
          projects.length > 0
            ? Math.round(projects.reduce((s, p) => s + Number(p.clarityScore || 0), 0) / projects.length)
            : 0;
        const atRiskProjects = projects.filter(
          (p) => p.status !== 'completed' && p.status !== 'archived' && (p.clarityScore < 65 || p.hoursUtilizationPct >= 85)
        ).length;

        sendJson(res, 200, {
          user: sanitizeUser(currentUser),
          metrics: {
            totalProjects: projects.length,
            activeProjects: projects.filter((p) => p.status === 'active').length,
            completedProjects: projects.filter((p) => p.status === 'completed').length,
            atRiskProjects,
            totalContractValue,
            approvedChangeOrderRevenue,
            pendingChangeOrderRevenue,
            totalProtectedRevenue: totalContractValue + approvedChangeOrderRevenue,
            averageClarityScore,
            totalBudgetedHours,
            totalLoggedHours,
            hoursUtilizationPct:
              totalBudgetedHours > 0 ? Math.round((totalLoggedHours / totalBudgetedHours) * 1000) / 10 : 0,
            pendingChangeOrdersCount: pendingChangeOrders.length,
            approvedChangeOrdersCount: Number(approvedCoAgg?.count || 0),
          },
          projects,
          pendingChangeOrders,
          recentAuditLogs,
        });
        return;
      }

      // =====================================================================
      // PROJECTS COLLECTION (GET / POST)
      // =====================================================================
      if (method === 'GET' && pathname === '/api/projects') {
        const statusFilter = url.searchParams.get('status');
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();

        let rows;
        if (statusFilter && VALID_PROJECT_STATUSES.has(statusFilter)) {
          rows = db
            .prepare('SELECT * FROM projects WHERE user_id = ? AND status = ? ORDER BY updated_at DESC, id DESC')
            .all(currentUser.id, statusFilter);
        } else {
          rows = db
            .prepare('SELECT * FROM projects WHERE user_id = ? ORDER BY updated_at DESC, id DESC')
            .all(currentUser.id);
        }

        const statsMap = getProjectStatsMap(db, currentUser.id);
        let projects = rows.map((row) => formatProjectSummary(row, statsMap.get(row.id)));

        if (q) {
          projects = projects.filter(
            (p) =>
              p.title.toLowerCase().includes(q) ||
              p.clientName.toLowerCase().includes(q) ||
              p.clientCompany.toLowerCase().includes(q) ||
              p.clientEmail.toLowerCase().includes(q)
          );
        }

        sendJson(res, 200, { projects });
        return;
      }

      if (method === 'POST' && pathname === '/api/projects') {
        const body = await readJsonBody(req);
        const title = String(body.title || '').trim();
        const clientName = String(body.clientName ?? body.client_name ?? '').trim();
        const clientEmail = String(body.clientEmail ?? body.client_email ?? '').trim().toLowerCase();
        const clientCompany = String(body.clientCompany ?? body.client_company ?? '').trim();
        const status = VALID_PROJECT_STATUSES.has(body.status) ? body.status : 'active';
        const baseFee = Number(body.baseFee ?? body.base_fee ?? 0);
        const currency = String(body.currency || currentUser.currency || 'USD').trim().toUpperCase();
        const hourlyRate = Number(body.hourlyRate ?? body.hourly_rate ?? currentUser.hourly_rate ?? 165);
        const budgetedHours = Number(body.budgetedHours ?? body.budgeted_hours ?? 0);
        const loggedHours = Number(body.loggedHours ?? body.logged_hours ?? 0);
        const revisionCap = Number(body.revisionCap ?? body.revision_cap ?? 2);
        const sowText = String(body.sowText ?? body.sow_text ?? '').trim();
        const startDate = body.startDate ?? body.start_date ?? null;
        const targetEndDate = body.targetEndDate ?? body.target_end_date ?? null;
        const deliverables = Array.isArray(body.deliverables) ? body.deliverables : [];
        const exclusions = Array.isArray(body.exclusions) ? body.exclusions : [];
        const milestones = Array.isArray(body.milestones) ? body.milestones : [];

        if (!title) {
          sendError(res, 400, 'Project title is required.');
          return;
        }
        if (!clientName) {
          sendError(res, 400, 'Client name is required.');
          return;
        }
        if (!clientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) {
          sendError(res, 400, 'A valid client email is required.');
          return;
        }
        if (!Number.isFinite(baseFee) || baseFee < 0 || !Number.isFinite(budgetedHours) || budgetedHours < 0) {
          sendError(res, 400, 'Fee and hours must be non-negative numbers.');
          return;
        }

        const analysis = analyzeScope({
          text: sowText,
          revisionCap,
          hasExclusions: exclusions.length > 0,
          hasPaymentSchedule: milestones.length > 0,
          hasChangeRate: /\b(?:change\s+order|hourly\s+rate|overage|\$\d+\s*\/?\s*(?:hr|hour))\b/i.test(sowText),
        });

        let projectId;
        db.exec('BEGIN');
        try {
          const resInsert = db
            .prepare(
              `INSERT INTO projects (
                user_id, title, client_name, client_email, client_company, status,
                base_fee, currency, hourly_rate, budgeted_hours, logged_hours,
                revision_cap, revisions_used, sow_text, clarity_score, clarity_grade,
                risk_level, start_date, target_end_date
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              currentUser.id,
              title,
              clientName,
              clientEmail,
              clientCompany,
              status,
              baseFee,
              currency,
              hourlyRate,
              budgetedHours,
              loggedHours,
              revisionCap,
              sowText,
              analysis.score,
              analysis.grade,
              analysis.riskLevel,
              startDate,
              targetEndDate
            );

          projectId = Number(resInsert.lastInsertRowid);

          const insDel = db.prepare(
            'INSERT INTO deliverables (project_id, title, description, status, due_date, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
          );
          deliverables.forEach((d, idx) => {
            const dTitle = typeof d === 'string' ? d.trim() : String(d?.title || '').trim();
            if (!dTitle) return;
            insDel.run(
              projectId,
              dTitle,
              typeof d === 'string' ? '' : String(d.description || ''),
              typeof d === 'string' ? 'pending' : String(d.status || 'pending'),
              typeof d === 'string' ? null : (d.dueDate ?? d.due_date ?? null),
              idx + 1
            );
          });

          const insExc = db.prepare('INSERT INTO exclusions (project_id, item) VALUES (?, ?)');
          exclusions.forEach((e) => {
            const item = typeof e === 'string' ? e.trim() : String(e?.item || '').trim();
            if (item) insExc.run(projectId, item);
          });

          const insMs = db.prepare(
            'INSERT INTO milestones (project_id, title, percentage, amount, due_date, status) VALUES (?, ?, ?, ?, ?, ?)'
          );
          milestones.forEach((m) => {
            const mTitle = String(m?.title || '').trim();
            if (!mTitle) return;
            const pct = Number(m.percentage ?? 0);
            const amt = Number(m.amount ?? (baseFee * pct) / 100);
            insMs.run(projectId, mTitle, pct, amt, m.dueDate ?? m.due_date ?? null, String(m.status || 'upcoming'));
          });

          logAudit(db, {
            userId: currentUser.id,
            projectId,
            actor: currentUser.name,
            action: 'project.created',
            details: { title, baseFee, clarityScore: analysis.score },
          });

          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }

        const full = getProjectWithDetails(db, projectId, currentUser.id);
        sendJson(res, 201, full);
        return;
      }

      // =====================================================================
      // SINGLE PROJECT ROUTES (/api/projects/:id, /hours, /export, /change-orders)
      // =====================================================================
      const projectHoursMatch = pathname.match(/^\/api\/projects\/(\d+)\/hours$/);
      if (method === 'POST' && projectHoursMatch) {
        const projectId = Number(projectHoursMatch[1]);
        const projectRow = db
          .prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?')
          .get(projectId, currentUser.id);
        if (!projectRow) {
          sendError(res, 404, 'Project not found.');
          return;
        }

        const body = await readJsonBody(req);
        const mode = body.mode === 'set' ? 'set' : 'add';
        const rawHours = body.hours ?? body.delta;
        const hours = Number(rawHours);
        const note = typeof body.note === 'string' ? body.note.trim() : '';

        if (!Number.isFinite(hours) || (mode === 'add' ? hours <= 0 : hours < 0)) {
          sendError(res, 400, mode === 'add' ? 'Hours to log must be a positive number.' : 'Hours must be a non-negative number.');
          return;
        }

        const newLoggedHours =
          mode === 'set'
            ? Math.round(hours * 100) / 100
            : Math.round((Number(projectRow.logged_hours || 0) + hours) * 100) / 100;

        db.prepare("UPDATE projects SET logged_hours = ?, updated_at = datetime('now') WHERE id = ?").run(
          newLoggedHours,
          projectId
        );

        logAudit(db, {
          userId: currentUser.id,
          projectId,
          actor: currentUser.name,
          action: 'project.hours_logged',
          details: { mode, hours, previousLoggedHours: projectRow.logged_hours, newLoggedHours, note },
        });

        const full = getProjectWithDetails(db, projectId, currentUser.id);
        sendJson(res, 200, {
          project: full.project,
          loggedHours: full.project.loggedHours,
          budgetedHours: full.project.budgetedHours,
          hoursUtilizationPct: full.project.hoursUtilizationPct,
          overBudget: full.project.budgetedHours > 0 && full.project.loggedHours > full.project.budgetedHours,
        });
        return;
      }

      const projectExportMatch = pathname.match(/^\/api\/projects\/(\d+)\/export$/);
      if (method === 'GET' && projectExportMatch) {
        const projectId = Number(projectExportMatch[1]);
        const full = getProjectWithDetails(db, projectId, currentUser.id);
        if (!full) {
          sendError(res, 404, 'Project not found.');
          return;
        }

        const format = (url.searchParams.get('format') || 'json').toLowerCase();
        if (format === 'csv') {
          const csv = buildProjectCsv(full.project, full.analysis);
          setSecurityHeaders(res);
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="scopelock-project-${projectId}.csv"`,
            'Cache-Control': 'no-store',
            'Content-Length': Buffer.byteLength(csv),
          });
          res.end(csv);
          return;
        }

        if (format === 'json') {
          const payload = {
            exportedAt: new Date().toISOString(),
            service: 'ScopeLock',
            project: full.project,
            analysis: full.analysis,
          };
          sendJson(res, 200, payload, {
            'Content-Disposition': `attachment; filename="scopelock-project-${projectId}.json"`,
          });
          return;
        }

        sendError(res, 400, 'Unsupported export format. Use format=json or format=csv.');
        return;
      }

      const projectCoCreateMatch = pathname.match(/^\/api\/projects\/(\d+)\/change-orders$/);
      if (method === 'POST' && projectCoCreateMatch) {
        const projectId = Number(projectCoCreateMatch[1]);
        const projectRow = db
          .prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?')
          .get(projectId, currentUser.id);
        if (!projectRow) {
          sendError(res, 404, 'Project not found.');
          return;
        }

        const body = await readJsonBody(req);
        const title = String(body.title || '').trim();
        const description = String(body.description || '').trim();
        const rationale = String(body.rationale || '').trim();
        const impactHours = Number(body.impactHours ?? body.impact_hours ?? 0);
        const impactDays = Number(body.impactDays ?? body.impact_days ?? 0);
        const computedFee =
          body.impactFee !== undefined || body.impact_fee !== undefined
            ? Number(body.impactFee ?? body.impact_fee)
            : Math.round(impactHours * Number(projectRow.hourly_rate || 0) * 100) / 100;
        const status = VALID_CO_STATUSES.has(body.status) ? body.status : 'pending';

        if (!title) {
          sendError(res, 400, 'Change order title is required.');
          return;
        }
        if (!description) {
          sendError(res, 400, 'Change order description is required.');
          return;
        }
        if (!Number.isFinite(impactHours) || impactHours < 0 || !Number.isFinite(computedFee) || computedFee < 0) {
          sendError(res, 400, 'Impact hours and fee must be non-negative numbers.');
          return;
        }

        const countRow = db.prepare('SELECT COUNT(*) AS count FROM change_orders WHERE project_id = ?').get(projectId);
        const seq = Number(countRow?.count || 0) + 1;
        const code = `CO-${String(seq).padStart(3, '0')}`;
        const portalToken = generateToken('portal', 16);

        const ins = db
          .prepare(
            `INSERT INTO change_orders (
              project_id, code, title, description, rationale,
              impact_hours, impact_fee, impact_days, status, portal_token
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(projectId, code, title, description, rationale, impactHours, computedFee, Math.max(0, Math.round(impactDays)), status, portalToken);

        const coId = Number(ins.lastInsertRowid);
        const coRow = db.prepare('SELECT * FROM change_orders WHERE id = ?').get(coId);

        logAudit(db, {
          userId: currentUser.id,
          projectId,
          changeOrderId: coId,
          actor: currentUser.name,
          action: 'change_order.created',
          details: { code, title, impactHours, impactFee: computedFee, portalToken },
        });

        sendJson(res, 201, { changeOrder: formatChangeOrder(coRow) });
        return;
      }

      const projectIdMatch = pathname.match(/^\/api\/projects\/(\d+)$/);
      if (projectIdMatch) {
        const projectId = Number(projectIdMatch[1]);

        if (method === 'GET') {
          const full = getProjectWithDetails(db, projectId, currentUser.id);
          if (!full) {
            sendError(res, 404, 'Project not found.');
            return;
          }
          sendJson(res, 200, full);
          return;
        }

        if (method === 'PUT' || method === 'PATCH') {
          const existing = db
            .prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?')
            .get(projectId, currentUser.id);
          if (!existing) {
            sendError(res, 404, 'Project not found.');
            return;
          }

          const body = await readJsonBody(req);
          const title = body.title !== undefined ? String(body.title).trim() : existing.title;
          const clientName =
            (body.clientName ?? body.client_name) !== undefined
              ? String(body.clientName ?? body.client_name).trim()
              : existing.client_name;
          const clientEmail =
            (body.clientEmail ?? body.client_email) !== undefined
              ? String(body.clientEmail ?? body.client_email).trim().toLowerCase()
              : existing.client_email;
          const clientCompany =
            (body.clientCompany ?? body.client_company) !== undefined
              ? String(body.clientCompany ?? body.client_company).trim()
              : existing.client_company;
          const status =
            body.status !== undefined && VALID_PROJECT_STATUSES.has(body.status) ? body.status : existing.status;
          const baseFee =
            (body.baseFee ?? body.base_fee) !== undefined ? Number(body.baseFee ?? body.base_fee) : existing.base_fee;
          const currency =
            body.currency !== undefined ? String(body.currency).trim().toUpperCase() : existing.currency;
          const hourlyRate =
            (body.hourlyRate ?? body.hourly_rate) !== undefined
              ? Number(body.hourlyRate ?? body.hourly_rate)
              : existing.hourly_rate;
          const budgetedHours =
            (body.budgetedHours ?? body.budgeted_hours) !== undefined
              ? Number(body.budgetedHours ?? body.budgeted_hours)
              : existing.budgeted_hours;
          const loggedHours =
            (body.loggedHours ?? body.logged_hours) !== undefined
              ? Number(body.loggedHours ?? body.logged_hours)
              : existing.logged_hours;
          const revisionCap =
            (body.revisionCap ?? body.revision_cap) !== undefined
              ? Number(body.revisionCap ?? body.revision_cap)
              : existing.revision_cap;
          const revisionsUsed =
            (body.revisionsUsed ?? body.revisions_used) !== undefined
              ? Number(body.revisionsUsed ?? body.revisions_used)
              : existing.revisions_used;
          const sowText =
            (body.sowText ?? body.sow_text) !== undefined ? String(body.sowText ?? body.sow_text) : existing.sow_text;
          const startDate =
            (body.startDate ?? body.start_date) !== undefined
              ? (body.startDate ?? body.start_date)
              : existing.start_date;
          const targetEndDate =
            (body.targetEndDate ?? body.target_end_date) !== undefined
              ? (body.targetEndDate ?? body.target_end_date)
              : existing.target_end_date;

          if (!title) {
            sendError(res, 400, 'Project title cannot be empty.');
            return;
          }

          db.exec('BEGIN');
          try {
            if (Array.isArray(body.deliverables)) {
              db.prepare('DELETE FROM deliverables WHERE project_id = ?').run(projectId);
              const insDel = db.prepare(
                'INSERT INTO deliverables (project_id, title, description, status, due_date, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
              );
              body.deliverables.forEach((d, idx) => {
                const dTitle = typeof d === 'string' ? d.trim() : String(d?.title || '').trim();
                if (!dTitle) return;
                insDel.run(
                  projectId,
                  dTitle,
                  typeof d === 'string' ? '' : String(d.description || ''),
                  typeof d === 'string' ? 'pending' : String(d.status || 'pending'),
                  typeof d === 'string' ? null : (d.dueDate ?? d.due_date ?? null),
                  idx + 1
                );
              });
            }

            if (Array.isArray(body.exclusions)) {
              db.prepare('DELETE FROM exclusions WHERE project_id = ?').run(projectId);
              const insExc = db.prepare('INSERT INTO exclusions (project_id, item) VALUES (?, ?)');
              body.exclusions.forEach((e) => {
                const item = typeof e === 'string' ? e.trim() : String(e?.item || '').trim();
                if (item) insExc.run(projectId, item);
              });
            }

            if (Array.isArray(body.milestones)) {
              db.prepare('DELETE FROM milestones WHERE project_id = ?').run(projectId);
              const insMs = db.prepare(
                'INSERT INTO milestones (project_id, title, percentage, amount, due_date, status) VALUES (?, ?, ?, ?, ?, ?)'
              );
              body.milestones.forEach((m) => {
                const mTitle = String(m?.title || '').trim();
                if (!mTitle) return;
                const pct = Number(m.percentage ?? 0);
                const amt = Number(m.amount ?? (baseFee * pct) / 100);
                insMs.run(projectId, mTitle, pct, amt, m.dueDate ?? m.due_date ?? null, String(m.status || 'upcoming'));
              });
            }

            const excCount = db.prepare('SELECT COUNT(*) AS count FROM exclusions WHERE project_id = ?').get(projectId).count;
            const msCount = db.prepare('SELECT COUNT(*) AS count FROM milestones WHERE project_id = ?').get(projectId).count;

            const analysis = analyzeScope({
              text: sowText,
              revisionCap,
              hasExclusions: excCount > 0,
              hasPaymentSchedule: msCount > 0,
              hasChangeRate: /\b(?:change\s+order|hourly\s+rate|overage|\$\d+\s*\/?\s*(?:hr|hour))\b/i.test(sowText),
            });

            db.prepare(
              `UPDATE projects
               SET title = ?, client_name = ?, client_email = ?, client_company = ?, status = ?,
                   base_fee = ?, currency = ?, hourly_rate = ?, budgeted_hours = ?, logged_hours = ?,
                   revision_cap = ?, revisions_used = ?, sow_text = ?, clarity_score = ?,
                   clarity_grade = ?, risk_level = ?, start_date = ?, target_end_date = ?,
                   updated_at = datetime('now')
               WHERE id = ?`
            ).run(
              title,
              clientName,
              clientEmail,
              clientCompany,
              status,
              baseFee,
              currency,
              hourlyRate,
              budgetedHours,
              loggedHours,
              revisionCap,
              revisionsUsed,
              sowText,
              analysis.score,
              analysis.grade,
              analysis.riskLevel,
              startDate,
              targetEndDate,
              projectId
            );

            const action =
              analysis.score - Number(existing.clarity_score || 0) >= 15 ? 'project.sow_hardened' : 'project.updated';

            logAudit(db, {
              userId: currentUser.id,
              projectId,
              actor: currentUser.name,
              action,
              details: {
                previousClarityScore: existing.clarity_score,
                clarityScore: analysis.score,
                status,
              },
            });

            db.exec('COMMIT');
          } catch (err) {
            db.exec('ROLLBACK');
            throw err;
          }

          const full = getProjectWithDetails(db, projectId, currentUser.id);
          sendJson(res, 200, full);
          return;
        }

        if (method === 'DELETE') {
          const existing = db
            .prepare('SELECT id, title FROM projects WHERE id = ? AND user_id = ?')
            .get(projectId, currentUser.id);
          if (!existing) {
            sendError(res, 404, 'Project not found.');
            return;
          }
          db.prepare('DELETE FROM projects WHERE id = ? AND user_id = ?').run(projectId, currentUser.id);
          sendJson(res, 200, { ok: true, deletedId: projectId });
          return;
        }
      }

      // =====================================================================
      // CHANGE ORDER PATCH (/api/change-orders/:id)
      // =====================================================================
      const coPatchMatch = pathname.match(/^\/api\/change-orders\/(\d+)$/);
      if (method === 'PATCH' && coPatchMatch) {
        const coId = Number(coPatchMatch[1]);
        const coRow = db
          .prepare(
            `SELECT c.* FROM change_orders c
             JOIN projects p ON p.id = c.project_id
             WHERE c.id = ? AND p.user_id = ?`
          )
          .get(coId, currentUser.id);

        if (!coRow) {
          sendError(res, 404, 'Change order not found.');
          return;
        }

        const body = await readJsonBody(req);
        const title = body.title !== undefined ? String(body.title).trim() : coRow.title;
        const description = body.description !== undefined ? String(body.description).trim() : coRow.description;
        const rationale = body.rationale !== undefined ? String(body.rationale).trim() : coRow.rationale;
        const impactHours =
          (body.impactHours ?? body.impact_hours) !== undefined
            ? Number(body.impactHours ?? body.impact_hours)
            : coRow.impact_hours;
        const impactFee =
          (body.impactFee ?? body.impact_fee) !== undefined
            ? Number(body.impactFee ?? body.impact_fee)
            : coRow.impact_fee;
        const impactDays =
          (body.impactDays ?? body.impact_days) !== undefined
            ? Number(body.impactDays ?? body.impact_days)
            : coRow.impact_days;
        const status =
          body.status !== undefined && VALID_CO_STATUSES.has(body.status) ? body.status : coRow.status;

        if (!title || !description) {
          sendError(res, 400, 'Title and description cannot be empty.');
          return;
        }

        let approvalHash = coRow.approval_hash;
        let decidedAt = coRow.decided_at;
        let signerName = coRow.signer_name;
        let signerEmail = coRow.signer_email;

        if ((status === 'approved' || status === 'declined') && !approvalHash) {
          decidedAt = new Date().toISOString();
          signerName = body.signerName || currentUser.name;
          signerEmail = body.signerEmail || currentUser.email;
          approvalHash = computeApprovalHash({
            changeOrderId: coRow.id,
            code: coRow.code,
            projectId: coRow.project_id,
            title,
            impactFee,
            impactHours,
            decision: status,
            signerName,
            signerEmail,
            decidedAt,
          });
        }

        db.prepare(
          `UPDATE change_orders
           SET title = ?, description = ?, rationale = ?, impact_hours = ?, impact_fee = ?,
               impact_days = ?, status = ?, signer_name = ?, signer_email = ?,
               decided_at = ?, approval_hash = ?, updated_at = datetime('now')
           WHERE id = ?`
        ).run(
          title,
          description,
          rationale,
          impactHours,
          impactFee,
          Math.max(0, Math.round(impactDays)),
          status,
          signerName,
          signerEmail,
          decidedAt,
          approvalHash,
          coId
        );

        logAudit(db, {
          userId: currentUser.id,
          projectId: coRow.project_id,
          changeOrderId: coId,
          actor: currentUser.name,
          action: 'change_order.updated',
          details: { code: coRow.code, status, impactFee, impactHours },
        });

        const updated = db.prepare('SELECT * FROM change_orders WHERE id = ?').get(coId);
        sendJson(res, 200, { changeOrder: formatChangeOrder(updated) });
        return;
      }

      // =====================================================================
      // DRAFT-ONLY GMAIL INTEGRATION
      // =====================================================================
      if (method === 'POST' && pathname === '/api/integrations/gmail/draft') {
        const body = await readJsonBody(req);
        const result = await createGmailDraft({
          to: body.to,
          subject: body.subject,
          bodyMarkdown: body.bodyMarkdown,
          body: body.body,
        });

        const projectId = body.projectId ? Number(body.projectId) : null;
        const changeOrderId = body.changeOrderId ? Number(body.changeOrderId) : null;
        if (projectId) {
          const owned = db
            .prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?')
            .get(projectId, currentUser.id);
          if (owned) {
            logAudit(db, {
              userId: currentUser.id,
              projectId,
              changeOrderId,
              actor: currentUser.name,
              action: 'gmail.draft_created',
              details: { recipient: result.recipient, subject: result.subject, mode: 'draft_only' },
            });
          }
        }

        sendJson(res, 200, result);
        return;
      }

      // Unknown API endpoint
      sendError(res, 404, `API endpoint not found: ${method} ${pathname}`);
    } catch (error) {
      const status = Number(error?.statusCode) || 500;
      const message = status >= 500 ? (error?.message || 'Internal server error.') : error.message;
      if (!res.headersSent) {
        sendError(res, status, message);
      }
    }
  };

  return { handler, db };
}

/**
 * Creates a configured ScopeLock HTTP server with its own SQLite connection.
 *
 * @param {object} [options]
 * @param {string} [options.dbPath] - Optional SQLite database file path (or `:memory:`)
 * @param {string} [options.publicDir] - Optional directory for static frontend assets
 */
export function createServer(options = {}) {
  const { handler, db } = createAppHandler(options);
  const server = http.createServer(handler);

  server.on('close', () => {
    try {
      db.close();
    } catch {
      // Ignore if already closed
    }
  });

  return { server, db };
}

// Auto-start when executed directly (`node server/server.js`)
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT || 3456);
  const { server } = createServer();
  server.listen(port, '0.0.0.0', () => {
    console.log(`ScopeLock server running at http://0.0.0.0:${port}`);
  });
}

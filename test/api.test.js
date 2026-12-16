import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server/server.js';
import { analyzeScope, RISK_RULES } from '../server/analyzer.js';
import { computeApprovalHash, DEMO_PORTAL_TOKEN } from '../server/db.js';

let server;
let baseUrl;
let tmpDir;

async function api(pathname, { method = 'GET', body, token, apiKey, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  if (apiKey) headers['X-API-Key'] = apiKey;
  if (cookie) headers.Cookie = cookie;

  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, headers: res.headers, data };
}

before(async () => {
  process.env.SCOPELOCK_GMAIL_DRY_RUN = '1';
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scopelock-test-'));
  const dbPath = path.join(tmpDir, 'test.db');

  const instance = createServer({ dbPath });
  server = instance.server;

  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  if (tmpDir) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

describe('ScopeLock API & Scope Clarity Engine', () => {
  it('GET /api/health returns healthy status and security headers', async () => {
    const res = await api('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    assert.equal(res.data.service, 'scopelock');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
  });

  it('Scope Clarity Engine implements >= 14 rules across 4 categories and auto-hardens weak SOWs to 90+', async () => {
    assert.ok(RISK_RULES.length >= 14, `Expected >= 14 risk rules, got ${RISK_RULES.length}`);
    const ruleCategories = new Set(RISK_RULES.map((r) => r.category));
    assert.deepEqual(ruleCategories, new Set(['ambiguity', 'boundaries', 'commercial', 'acceptance']));

    const weakSow =
      'We will do a full redesign of the web app, branding, marketing assets, etc. ' +
      'Includes unlimited revisions and minor tweaks as needed until client is satisfied. ' +
      'Timeline is ASAP and mobile deliverables are TBD on a best effort basis with ongoing support.';

    // Test unauthenticated POST /api/analyze
    const weakRes = await api('/api/analyze', {
      method: 'POST',
      body: {
        text: weakSow,
        revisionCap: 0,
        hasExclusions: false,
        hasPaymentSchedule: false,
        hasChangeRate: false,
      },
    });

    assert.equal(weakRes.status, 200);
    assert.ok(weakRes.data.score < 45, `Expected weak SOW score < 45, got ${weakRes.data.score}`);
    assert.ok(['D', 'F'].includes(weakRes.data.grade));
    assert.ok(['high', 'critical'].includes(weakRes.data.riskLevel));
    assert.ok(weakRes.data.findings.length >= 10, `Expected >= 10 findings, got ${weakRes.data.findings.length}`);
    assert.ok(weakRes.data.hardenedText.length > weakSow.length);

    // Re-analyze hardened SOW with zero metadata flags to prove text itself is self-sufficiently hardened
    const hardenedAnalysis = analyzeScope({ text: weakRes.data.hardenedText });
    assert.ok(
      hardenedAnalysis.score >= 90,
      `Expected hardened SOW score >= 90, got ${hardenedAnalysis.score} (remaining findings: ${JSON.stringify(
        hardenedAnalysis.findings.map((f) => f.id)
      )})`
    );
    assert.equal(hardenedAnalysis.grade, 'A');
    assert.equal(hardenedAnalysis.riskLevel, 'low');
  });

  it('Enforces auth guard on protected endpoints', async () => {
    const me = await api('/api/auth/me');
    assert.equal(me.status, 401);

    const dash = await api('/api/dashboard');
    assert.equal(dash.status, 401);

    const projects = await api('/api/projects');
    assert.equal(projects.status, 401);

    const gmail = await api('/api/integrations/gmail/draft', {
      method: 'POST',
      body: { to: 'client@example.com', subject: 'Test', bodyMarkdown: 'Hello' },
    });
    assert.equal(gmail.status, 401);
  });

  it('Supports user registration, duplicate guard, login, API key auth, and logout', async () => {
    // Reject short password
    const badPass = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'new@agency.io', password: 'short', name: 'Elena Vance' },
    });
    assert.equal(badPass.status, 400);

    // Register valid user
    const reg = await api('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'elena@vancestudio.io',
        password: 'StrongPassword123!',
        name: 'Elena Vance',
        agencyName: 'Vance Digital',
        hourlyRate: 180,
      },
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.data.user.email, 'elena@vancestudio.io');
    assert.equal(reg.data.user.password_hash, undefined);
    assert.ok(reg.data.token);
    assert.ok(reg.data.user.apiKey.startsWith('sl_live_'));

    // Duplicate email -> 409
    const dup = await api('/api/auth/register', {
      method: 'POST',
      body: { email: 'elena@vancestudio.io', password: 'StrongPassword123!', name: 'Elena' },
    });
    assert.equal(dup.status, 409);

    // Wrong password -> 401
    const badLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'elena@vancestudio.io', password: 'WrongPassword!' },
    });
    assert.equal(badLogin.status, 401);

    // Valid login
    const login = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'elena@vancestudio.io', password: 'StrongPassword123!' },
    });
    assert.equal(login.status, 200);
    const sessionToken = login.data.token;

    // GET /api/auth/me via Bearer session token
    const meToken = await api('/api/auth/me', { token: sessionToken });
    assert.equal(meToken.status, 200);
    assert.equal(meToken.data.user.email, 'elena@vancestudio.io');

    // GET /api/auth/me via X-API-Key
    const meApiKey = await api('/api/auth/me', { apiKey: reg.data.user.apiKey });
    assert.equal(meApiKey.status, 200);
    assert.equal(meApiKey.data.user.email, 'elena@vancestudio.io');

    // Logout invalidates session token
    const logout = await api('/api/auth/logout', { method: 'POST', token: sessionToken });
    assert.equal(logout.status, 200);
    const afterLogout = await api('/api/auth/me', { token: sessionToken });
    assert.equal(afterLogout.status, 401);
  });

  it('Demo login loads seeded agency portfolio, metrics, high-risk Kestrel SOW, and inspectable Meridian portal', async () => {
    const demo = await api('/api/auth/demo', { method: 'POST' });
    assert.equal(demo.status, 200);
    assert.equal(demo.data.user.email, 'founder@scopelock.io');
    assert.equal(demo.data.user.agencyName, 'Northstar Product Studio');
    const token = demo.data.token;

    const dash = await api('/api/dashboard', { token });
    assert.equal(dash.status, 200);
    assert.equal(dash.data.metrics.totalProjects, 3);
    assert.equal(dash.data.metrics.activeProjects, 2);
    assert.equal(dash.data.metrics.completedProjects, 1);
    assert.equal(dash.data.metrics.totalContractValue, 86500); // 42000 + 18500 + 26000
    assert.equal(dash.data.metrics.approvedChangeOrderRevenue, 9750); // 6800 + 2950
    assert.equal(dash.data.metrics.pendingChangeOrderRevenue, 7500); // 4200 + 3300

    const meridian = dash.data.projects.find((p) => p.title.includes('Meridian FinTech'));
    const kestrel = dash.data.projects.find((p) => p.title.includes('Kestrel Robotics'));
    assert.ok(meridian, 'Seeded Meridian FinTech project missing');
    assert.ok(kestrel, 'Seeded Kestrel Robotics project missing');
    assert.ok(meridian.clarityScore >= 90, `Meridian clarity score expected >= 90, got ${meridian.clarityScore}`);
    assert.ok(kestrel.clarityScore < 55, `Kestrel clarity score expected < 55, got ${kestrel.clarityScore}`);

    // Known demo portal token is immediately inspectable without auth
    const portal = await api(`/api/portal/${DEMO_PORTAL_TOKEN}`);
    assert.equal(portal.status, 200);
    assert.equal(portal.data.changeOrder.code, 'CO-002');
    assert.equal(portal.data.changeOrder.impactFee, 4200);
    assert.equal(portal.data.changeOrder.status, 'pending');
    assert.equal(portal.data.agency.agencyName, 'Northstar Product Studio');
  });

  it('Supports full project CRUD, auto-harden update, hours logging, change orders, signed portal + SHA-256 verification, exports, and Gmail dry-run draft', async () => {
    const demo = await api('/api/auth/demo', { method: 'POST' });
    const token = demo.data.token;

    // 1. Create a new project with a risky SOW
    const createRes = await api('/api/projects', {
      method: 'POST',
      token,
      body: {
        title: 'Apex Logistics — Dispatch Portal MVP',
        clientName: 'Marcus Chen',
        clientEmail: 'marcus@apexlogistics.io',
        clientCompany: 'Apex Logistics',
        baseFee: 24000,
        hourlyRate: 160,
        budgetedHours: 120,
        revisionCap: 0,
        sowText: 'Full redesign of dispatch portal with unlimited revisions, minor tweaks as needed, and features TBD.',
        deliverables: [
          { title: 'Live Fleet Map View', description: 'Real-time WebSocket telemetry map', status: 'in_progress' },
          { title: 'Driver Assignment Queue', description: 'Drag-and-drop dispatch scheduler', status: 'pending' },
        ],
      },
    });
    assert.equal(createRes.status, 201);
    const projectId = createRes.data.project.id;
    assert.ok(createRes.data.project.clarityScore < 55);
    assert.equal(createRes.data.project.deliverables.length, 2);

    // 2. Auto-harden SOW via PUT /api/projects/:id
    const hardenedText = createRes.data.analysis.hardenedText;
    const updateRes = await api(`/api/projects/${projectId}`, {
      method: 'PUT',
      token,
      body: {
        sowText: hardenedText,
        revisionCap: 2,
        exclusions: ['Native mobile driver apps', 'Legacy SAP ERP integration'],
        milestones: [
          { title: 'Kickoff Deposit', percentage: 50, amount: 12000, status: 'paid' },
          { title: 'Final Acceptance', percentage: 50, amount: 12000, status: 'upcoming' },
        ],
      },
    });
    assert.equal(updateRes.status, 200);
    assert.ok(updateRes.data.project.clarityScore >= 90, `Expected hardened score >= 90, got ${updateRes.data.project.clarityScore}`);
    assert.equal(updateRes.data.project.exclusions.length, 2);
    assert.equal(updateRes.data.project.milestones.length, 2);

    // 3. Log hours (add & set)
    const addHours = await api(`/api/projects/${projectId}/hours`, {
      method: 'POST',
      token,
      body: { hours: 48.5, note: 'Sprint 1 map integration' },
    });
    assert.equal(addHours.status, 200);
    assert.equal(addHours.data.loggedHours, 48.5);
    assert.equal(addHours.data.overBudget, false);

    const overHours = await api(`/api/projects/${projectId}/hours`, {
      method: 'POST',
      token,
      body: { hours: 125, mode: 'set', note: 'Manual reconciliation' },
    });
    assert.equal(overHours.status, 200);
    assert.equal(overHours.data.loggedHours, 125);
    assert.equal(overHours.data.overBudget, true);

    // 4. Create Change Order & patch it
    const coCreate = await api(`/api/projects/${projectId}/change-orders`, {
      method: 'POST',
      token,
      body: {
        title: 'Automated SMS Driver Delay Alerts',
        description: 'Integrate Twilio webhook alerts when route ETA slips by >15 minutes.',
        rationale: 'Requested by ops director during Sprint 1 demo; outside base SOW.',
        impactHours: 16,
        impactDays: 3,
      },
    });
    assert.equal(coCreate.status, 201);
    const co = coCreate.data.changeOrder;
    assert.equal(co.code, 'CO-001');
    assert.equal(co.impactFee, 2560); // 16 * 160 auto-computed
    assert.equal(co.status, 'pending');
    assert.ok(co.portalToken.startsWith('portal_'));

    const coPatch = await api(`/api/change-orders/${co.id}`, {
      method: 'PATCH',
      token,
      body: { impactFee: 2800 },
    });
    assert.equal(coPatch.status, 200);
    assert.equal(coPatch.data.changeOrder.impactFee, 2800);

    // 5. Public Portal Fetch + Digital Signature Approval + SHA-256 Verification
    const portalGet = await api(`/api/portal/${co.portalToken}`);
    assert.equal(portalGet.status, 200);
    assert.equal(portalGet.data.changeOrder.id, co.id);
    assert.equal(portalGet.data.summary.originalContractValue, 24000);
    assert.equal(portalGet.data.summary.thisChangeOrderFee, 2800);
    assert.equal(portalGet.data.summary.newProjectedTotal, 26800);

    const signRes = await api(`/api/portal/${co.portalToken}/respond`, {
      method: 'POST',
      body: {
        decision: 'approved',
        signerName: 'Marcus Chen',
        signerEmail: 'marcus@apexlogistics.io',
        signerTitle: 'Director of Operations',
        comment: 'Approved for immediate Sprint 2 kickoff.',
      },
    });
    assert.equal(signRes.status, 200);
    assert.equal(signRes.data.ok, true);
    assert.equal(signRes.data.changeOrder.status, 'approved');
    assert.match(signRes.data.approvalHash, /^[a-f0-9]{64}$/);

    // Verify SHA-256 tamper-evident hash matches canonical recomputation
    const expectedHash = computeApprovalHash({
      changeOrderId: co.id,
      code: co.code,
      projectId,
      title: co.title,
      impactFee: 2800,
      impactHours: 16,
      decision: 'approved',
      signerName: 'Marcus Chen',
      signerEmail: 'marcus@apexlogistics.io',
      decidedAt: signRes.data.decidedAt,
    });
    assert.equal(signRes.data.approvalHash, expectedHash);

    // Duplicate response must return 409 Conflict
    const dupSign = await api(`/api/portal/${co.portalToken}/respond`, {
      method: 'POST',
      body: { decision: 'declined', signerName: 'Marcus Chen' },
    });
    assert.equal(dupSign.status, 409);

    // 6. Export JSON & CSV
    const jsonExport = await api(`/api/projects/${projectId}/export?format=json`, { token });
    assert.equal(jsonExport.status, 200);
    assert.equal(jsonExport.data.project.id, projectId);
    assert.equal(jsonExport.data.project.approvedCoTotal, 2800);
    assert.equal(jsonExport.data.project.totalContractValue, 26800);

    const csvExport = await api(`/api/projects/${projectId}/export?format=csv`, { token });
    assert.equal(csvExport.status, 200);
    assert.ok(csvExport.headers.get('content-type').includes('text/csv'));
    assert.ok(csvExport.data.includes('Apex Logistics — Dispatch Portal MVP'));
    assert.ok(csvExport.data.includes('CO-001'));
    assert.ok(csvExport.data.includes(expectedHash));

    // 7. Draft-only Gmail integration (dry-run mode)
    const draftRes = await api('/api/integrations/gmail/draft', {
      method: 'POST',
      token,
      body: {
        to: 'marcus@apexlogistics.io',
        subject: 'Change Order CO-001 Confirmed — Apex Logistics',
        bodyMarkdown: 'Hi Marcus,\n\nThank you for approving **CO-001** (+$2,800).',
        projectId,
        changeOrderId: co.id,
      },
    });
    assert.equal(draftRes.status, 200);
    assert.equal(draftRes.data.ok, true);
    assert.equal(draftRes.data.mode, 'draft_only');
    assert.equal(draftRes.data.dryRun, true);
    assert.equal(draftRes.data.recipient, 'marcus@apexlogistics.io');

    // Invalid recipient rejected
    const badDraft = await api('/api/integrations/gmail/draft', {
      method: 'POST',
      token,
      body: { to: 'not-an-email', subject: 'Hello', bodyMarkdown: 'Body' },
    });
    assert.equal(badDraft.status, 400);

    // 8. Delete project and verify cleanup
    const delRes = await api(`/api/projects/${projectId}`, { method: 'DELETE', token });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.ok, true);

    const afterDel = await api(`/api/projects/${projectId}`, { token });
    assert.equal(afterDel.status, 404);
  });

  it('Enforces tenant isolation, cookie auth, and malformed JSON handling', async () => {
    // Login as demo user and capture Set-Cookie
    const demo = await api('/api/auth/demo', { method: 'POST' });
    const rawSetCookie = demo.headers.get('set-cookie');
    assert.ok(rawSetCookie && rawSetCookie.includes('scopelock_session='));
    const cookiePair = rawSetCookie.split(';')[0];

    // Authenticate using cookie alone
    const meViaCookie = await api('/api/auth/me', { cookie: cookiePair });
    assert.equal(meViaCookie.status, 200);
    assert.equal(meViaCookie.data.user.email, 'founder@scopelock.io');

    // Demo user owns project 1; second user must receive 404
    const otherUser = await api('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'other@tenant.io',
        password: 'TenantPassword123!',
        name: 'Other Founder',
      },
    });
    assert.equal(otherUser.status, 201);

    const crossTenantGet = await api('/api/projects/1', { token: otherUser.data.token });
    assert.equal(crossTenantGet.status, 404);

    const crossTenantDelete = await api('/api/projects/1', { method: 'DELETE', token: otherUser.data.token });
    assert.equal(crossTenantDelete.status, 404);

    // Malformed JSON -> 400
    const badJsonRes = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid json',
    });
    assert.equal(badJsonRes.status, 400);
    const badJsonBody = await badJsonRes.json();
    assert.ok(badJsonBody.error);
  });

  it('Serves static assets with proper MIME types and SPA fallback for / and /portal/:token', async () => {
    const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scopelock-public-'));
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><html><body>ScopeLock SPA</body></html>');
    fs.writeFileSync(path.join(staticDir, 'styles.css'), 'body { color: #0f172a; }');
    fs.writeFileSync(path.join(staticDir, 'app.js'), 'console.log("scopelock");');

    const { server: staticServer } = createServer({
      dbPath: ':memory:',
      publicDir: staticDir,
    });

    await new Promise((resolve) => staticServer.listen(0, '127.0.0.1', resolve));
    const staticBase = `http://127.0.0.1:${staticServer.address().port}`;

    try {
      const rootRes = await fetch(`${staticBase}/`);
      assert.equal(rootRes.status, 200);
      assert.ok(rootRes.headers.get('content-type').includes('text/html'));
      assert.ok((await rootRes.text()).includes('ScopeLock SPA'));

      const portalSpaRes = await fetch(`${staticBase}/portal/${DEMO_PORTAL_TOKEN}`);
      assert.equal(portalSpaRes.status, 200);
      assert.ok(portalSpaRes.headers.get('content-type').includes('text/html'));

      const cssRes = await fetch(`${staticBase}/styles.css`);
      assert.equal(cssRes.status, 200);
      assert.ok(cssRes.headers.get('content-type').includes('text/css'));

      const jsRes = await fetch(`${staticBase}/app.js`);
      assert.equal(jsRes.status, 200);
      assert.ok(jsRes.headers.get('content-type').includes('application/javascript'));

      const missingAsset = await fetch(`${staticBase}/missing.png`);
      assert.equal(missingAsset.status, 404);

      const unknownApiUnauth = await fetch(`${staticBase}/api/does-not-exist`);
      assert.equal(unknownApiUnauth.status, 401);
      assert.ok(unknownApiUnauth.headers.get('content-type').includes('application/json'));

      const demoRes = await fetch(`${staticBase}/api/auth/demo`, { method: 'POST' });
      const { token: staticToken } = await demoRes.json();
      const unknownApiAuth = await fetch(`${staticBase}/api/does-not-exist`, {
        headers: { Authorization: `Bearer ${staticToken}` },
      });
      assert.equal(unknownApiAuth.status, 404);
      assert.ok(unknownApiAuth.headers.get('content-type').includes('application/json'));
    } finally {
      await new Promise((resolve) => staticServer.close(resolve));
      fs.rmSync(staticDir, { recursive: true, force: true });
    }
  });

  it('Handles Vercel serverless rewrites, pre-parsed req.body, and VERCEL=1 cloud Gmail draft fallback', async () => {
    const { default: vercelHandler } = await import('../api/index.js');
    const { createGmailDraft } = await import('../server/gmail-bridge.js');
    const { EventEmitter } = await import('node:events');

    const prevVercel = process.env.VERCEL;
    const prevDryRun = process.env.SCOPELOCK_GMAIL_DRY_RUN;
    const prevDb = process.env.SCOPELOCK_DB;
    const serverlessDb = path.join(tmpDir, 'vercel-test.db');

    function invokeMockReq({ method = 'GET', url, headers = {}, body } = {}) {
      return new Promise((resolve) => {
        const req = new EventEmitter();
        req.method = method;
        req.url = url;
        req.headers = { host: 'scopelock.vercel.app', ...headers };
        if (body !== undefined) req.body = body;
        req.readableEnded = true;

        const responseHeaders = {};
        const chunks = [];
        let statusCode = 200;

        const res = {
          headersSent: false,
          setHeader(k, v) {
            responseHeaders[k.toLowerCase()] = v;
          },
          writeHead(code, hdrs = {}) {
            statusCode = code;
            for (const [k, v] of Object.entries(hdrs)) {
              responseHeaders[k.toLowerCase()] = v;
            }
            this.headersSent = true;
          },
          end(chunk) {
            if (chunk !== undefined) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
            }
            const raw = Buffer.concat(chunks).toString('utf8');
            let parsed = raw;
            try {
              parsed = JSON.parse(raw);
            } catch {
              // Keep raw string
            }
            resolve({ status: statusCode, headers: responseHeaders, data: parsed });
          },
        };

        vercelHandler(req, res);
      });
    }

    try {
      process.env.VERCEL = '1';
      process.env.SCOPELOCK_DB = serverlessDb;
      delete process.env.SCOPELOCK_GMAIL_DRY_RUN;

      // 1. Rewritten /api/health via vercel.json -> /api/index.js?__scopelock_path=health
      const healthRes = await invokeMockReq({
        method: 'GET',
        url: '/api/index.js?__scopelock_path=health',
      });
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.data.ok, true);
      assert.equal(healthRes.data.service, 'scopelock');

      // 2. Pre-parsed req.body on POST /api/analyze does not hang
      const analyzeRes = await invokeMockReq({
        method: 'POST',
        url: '/api/index.js?__scopelock_path=analyze',
        body: { text: 'Full redesign with unlimited revisions and minor tweaks TBD.' },
      });
      assert.equal(analyzeRes.status, 200);
      assert.ok(analyzeRes.data.score < 50);
      assert.ok(analyzeRes.data.findings.length >= 5);

      // 3. Demo login sets Secure cookie and returns signed serverless sl_v1 token
      const demoRes = await invokeMockReq({
        method: 'POST',
        url: '/api/index.js?__scopelock_path=auth/demo',
        body: {},
      });
      assert.equal(demoRes.status, 200);
      assert.ok(demoRes.data.token.startsWith('sl_v1.'));
      assert.ok(String(demoRes.headers['set-cookie']).includes('Secure'));

      // 4. Cloud Gmail fallback under VERCEL=1
      const draftRes = await createGmailDraft({
        to: 'maya@meridianfintech.co',
        subject: 'CO-002 Approval Request',
        bodyMarkdown: 'Please review the portal link.',
      });
      assert.equal(draftRes.ok, true);
      assert.equal(draftRes.mode, 'draft_only_cloud');
      assert.ok(draftRes.gmailComposeUrl.startsWith('https://mail.google.com/mail/'));
      assert.ok(draftRes.gmailComposeUrl.includes('maya%40meridianfintech.co'));
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
      if (prevDryRun === undefined) delete process.env.SCOPELOCK_GMAIL_DRY_RUN;
      else process.env.SCOPELOCK_GMAIL_DRY_RUN = prevDryRun;
      if (prevDb === undefined) delete process.env.SCOPELOCK_DB;
      else process.env.SCOPELOCK_DB = prevDb;
    }
  });
});

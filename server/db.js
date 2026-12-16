/**
 * ScopeLock — SQLite Database Layer, Schema, Helpers & Seed Data
 * Uses Node.js 22 built-in `node:sqlite` (`DatabaseSync`) with zero external dependencies.
 */

import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeScope } from './analyzer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');

export const DEMO_USER_EMAIL = 'founder@scopelock.io';
export const DEMO_PORTAL_TOKEN = 'portal_meridian_co002_demo';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function generateToken(prefix = '', bytes = 24) {
  const hex = crypto.randomBytes(bytes).toString('hex');
  return prefix ? `${prefix}_${hex}` : hex;
}

/**
 * Computes a deterministic SHA-256 tamper-evident approval hash for a client decision.
 */
export function computeApprovalHash({
  changeOrderId,
  code,
  projectId,
  title,
  impactFee,
  impactHours,
  decision,
  signerName,
  signerEmail,
  decidedAt,
}) {
  const canonicalPayload = JSON.stringify({
    changeOrderId: Number(changeOrderId),
    code: String(code || ''),
    projectId: Number(projectId),
    title: String(title || ''),
    impactFee: Number(impactFee || 0),
    impactHours: Number(impactHours || 0),
    decision: String(decision || ''),
    signerName: String(signerName || ''),
    signerEmail: String(signerEmail || ''),
    decidedAt: String(decidedAt || ''),
  });
  return crypto.createHash('sha256').update(canonicalPayload).digest('hex');
}

export function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    agencyName: row.agency_name,
    hourlyRate: row.hourly_rate,
    currency: row.currency,
    apiKey: row.api_key,
    createdAt: row.created_at,
  };
}

export function formatDeliverable(row) {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    description: row.description,
    status: row.status,
    dueDate: row.due_date,
    sortOrder: row.sort_order,
  };
}

export function formatExclusion(row) {
  return {
    id: row.id,
    projectId: row.project_id,
    item: row.item,
  };
}

export function formatMilestone(row) {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    percentage: row.percentage,
    amount: row.amount,
    dueDate: row.due_date,
    status: row.status,
  };
}

export function formatChangeOrder(row) {
  return {
    id: row.id,
    projectId: row.project_id,
    code: row.code,
    title: row.title,
    description: row.description,
    rationale: row.rationale,
    impactHours: row.impact_hours,
    impactFee: row.impact_fee,
    impactDays: row.impact_days,
    status: row.status,
    portalToken: row.portal_token,
    portalUrl: `/portal/${row.portal_token}`,
    signerName: row.signer_name,
    signerEmail: row.signer_email,
    signerTitle: row.signer_title,
    decisionComment: row.decision_comment,
    decidedAt: row.decided_at,
    approvalHash: row.approval_hash,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function formatAuditLog(row) {
  let parsedDetails = {};
  try {
    parsedDetails = row.details ? JSON.parse(row.details) : {};
  } catch {
    parsedDetails = { raw: row.details };
  }
  return {
    id: row.id,
    userId: row.user_id,
    projectId: row.project_id,
    changeOrderId: row.change_order_id,
    actor: row.actor,
    action: row.action,
    details: parsedDetails,
    createdAt: row.created_at,
  };
}

export function formatProjectSummary(row, stats = {}) {
  const budgeted = Number(row.budgeted_hours || 0);
  const logged = Number(row.logged_hours || 0);
  const hoursUtilizationPct = budgeted > 0 ? Math.round((logged / budgeted) * 1000) / 10 : 0;
  const approvedCoTotal = Number(stats.approvedCoTotal || 0);
  const pendingCoTotal = Number(stats.pendingCoTotal || 0);
  const burnStatus =
    hoursUtilizationPct >= 100
      ? 'over_budget'
      : hoursUtilizationPct >= 80
        ? 'warning'
        : 'healthy';

  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    clientName: row.client_name,
    clientEmail: row.client_email,
    clientCompany: row.client_company,
    status: row.status,
    baseFee: row.base_fee,
    currency: row.currency,
    hourlyRate: row.hourly_rate,
    budgetedHours: budgeted,
    loggedHours: logged,
    hoursUtilizationPct,
    burnStatus,
    revisionCap: row.revision_cap,
    revisionsUsed: row.revisions_used,
    sowText: row.sow_text,
    clarityScore: row.clarity_score,
    clarityGrade: row.clarity_grade,
    riskLevel: row.risk_level,
    startDate: row.start_date,
    targetEndDate: row.target_end_date,
    approvedCoTotal,
    pendingCoTotal,
    totalContractValue: Number(row.base_fee || 0) + approvedCoTotal,
    deliverablesCount: stats.deliverablesCount ?? 0,
    exclusionsCount: stats.exclusionsCount ?? 0,
    milestonesCount: stats.milestonesCount ?? 0,
    changeOrdersCount: stats.changeOrdersCount ?? 0,
    pendingChangeOrdersCount: stats.pendingChangeOrdersCount ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function logAudit(db, { userId = null, projectId = null, changeOrderId = null, actor, action, details = {} }) {
  const stmt = db.prepare(`
    INSERT INTO audit_logs (user_id, project_id, change_order_id, actor, action, details)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    userId,
    projectId,
    changeOrderId,
    String(actor || 'system'),
    String(action),
    JSON.stringify(details || {})
  );
}

export function getProjectWithDetails(db, projectId, userId) {
  const projectRow = userId
    ? db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(projectId, userId)
    : db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);

  if (!projectRow) return null;

  const deliverables = db
    .prepare('SELECT * FROM deliverables WHERE project_id = ? ORDER BY sort_order ASC, id ASC')
    .all(projectRow.id)
    .map(formatDeliverable);

  const exclusions = db
    .prepare('SELECT * FROM exclusions WHERE project_id = ? ORDER BY id ASC')
    .all(projectRow.id)
    .map(formatExclusion);

  const milestones = db
    .prepare('SELECT * FROM milestones WHERE project_id = ? ORDER BY id ASC')
    .all(projectRow.id)
    .map(formatMilestone);

  const changeOrders = db
    .prepare('SELECT * FROM change_orders WHERE project_id = ? ORDER BY id DESC')
    .all(projectRow.id)
    .map(formatChangeOrder);

  const auditLogs = db
    .prepare('SELECT * FROM audit_logs WHERE project_id = ? ORDER BY id DESC LIMIT 30')
    .all(projectRow.id)
    .map(formatAuditLog);

  const approvedCoTotal = changeOrders
    .filter((co) => co.status === 'approved')
    .reduce((sum, co) => sum + Number(co.impactFee || 0), 0);
  const pendingCoTotal = changeOrders
    .filter((co) => co.status === 'pending')
    .reduce((sum, co) => sum + Number(co.impactFee || 0), 0);
  const pendingChangeOrdersCount = changeOrders.filter((co) => co.status === 'pending').length;

  const summary = formatProjectSummary(projectRow, {
    approvedCoTotal,
    pendingCoTotal,
    deliverablesCount: deliverables.length,
    exclusionsCount: exclusions.length,
    milestonesCount: milestones.length,
    changeOrdersCount: changeOrders.length,
    pendingChangeOrdersCount,
  });

  const analysis = analyzeScope({
    text: projectRow.sow_text,
    revisionCap: projectRow.revision_cap,
    hasExclusions: exclusions.length > 0,
    hasPaymentSchedule: milestones.length > 0,
    hasChangeRate: /\b(?:change\s+order|hourly\s+rate|overage|\$\d+\s*\/?\s*(?:hr|hour))\b/i.test(
      projectRow.sow_text || ''
    ),
  });

  return {
    project: {
      ...summary,
      deliverables,
      exclusions,
      milestones,
      changeOrders,
      auditLogs,
    },
    analysis,
  };
}

function createSchema(db) {
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      agency_name TEXT NOT NULL DEFAULT '',
      hourly_rate REAL NOT NULL DEFAULT 150,
      currency TEXT NOT NULL DEFAULT 'USD',
      api_key TEXT UNIQUE NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      client_name TEXT NOT NULL,
      client_email TEXT NOT NULL,
      client_company TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      base_fee REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'USD',
      hourly_rate REAL NOT NULL DEFAULT 165,
      budgeted_hours REAL NOT NULL DEFAULT 0,
      logged_hours REAL NOT NULL DEFAULT 0,
      revision_cap INTEGER NOT NULL DEFAULT 2,
      revisions_used INTEGER NOT NULL DEFAULT 0,
      sow_text TEXT NOT NULL DEFAULT '',
      clarity_score INTEGER NOT NULL DEFAULT 0,
      clarity_grade TEXT NOT NULL DEFAULT 'C',
      risk_level TEXT NOT NULL DEFAULT 'moderate',
      start_date TEXT,
      target_end_date TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS deliverables (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      due_date TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS exclusions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      item TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS milestones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      percentage REAL NOT NULL DEFAULT 0,
      amount REAL NOT NULL DEFAULT 0,
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'upcoming'
    );

    CREATE TABLE IF NOT EXISTS change_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      rationale TEXT NOT NULL DEFAULT '',
      impact_hours REAL NOT NULL DEFAULT 0,
      impact_fee REAL NOT NULL DEFAULT 0,
      impact_days INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      portal_token TEXT UNIQUE NOT NULL,
      signer_name TEXT,
      signer_email TEXT,
      signer_title TEXT,
      decision_comment TEXT,
      decided_at TEXT,
      approval_hash TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      change_order_id INTEGER REFERENCES change_orders(id) ON DELETE CASCADE,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id);
    CREATE INDEX IF NOT EXISTS idx_change_orders_project ON change_orders(project_id);
    CREATE INDEX IF NOT EXISTS idx_change_orders_token ON change_orders(portal_token);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_project ON audit_logs(project_id);
  `);
}

function seedDatabase(db) {
  const existing = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  if (existing && existing.count > 0) return;

  const insertUser = db.prepare(`
    INSERT INTO users (email, password_hash, name, agency_name, hourly_rate, currency, api_key)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const userRes = insertUser.run(
    DEMO_USER_EMAIL,
    hashPassword('DemoScope2026!'),
    'Aarav Mehta',
    'Northstar Product Studio',
    165,
    'USD',
    'sl_live_demo_northstar_2026'
  );
  const userId = Number(userRes.lastInsertRowid);

  const insertProject = db.prepare(`
    INSERT INTO projects (
      user_id, title, client_name, client_email, client_company, status,
      base_fee, currency, hourly_rate, budgeted_hours, logged_hours,
      revision_cap, revisions_used, sow_text, clarity_score, clarity_grade,
      risk_level, start_date, target_end_date
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertDeliverable = db.prepare(`
    INSERT INTO deliverables (project_id, title, description, status, due_date, sort_order)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const insertExclusion = db.prepare(`
    INSERT INTO exclusions (project_id, item) VALUES (?, ?)
  `);

  const insertMilestone = db.prepare(`
    INSERT INTO milestones (project_id, title, percentage, amount, due_date, status)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const insertChangeOrder = db.prepare(`
    INSERT INTO change_orders (
      project_id, code, title, description, rationale,
      impact_hours, impact_fee, impact_days, status, portal_token,
      signer_name, signer_email, signer_title, decision_comment,
      decided_at, approval_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // =========================================================================
  // PROJECT 1: Meridian FinTech — Web Platform Re-Architecture (High Clarity)
  // =========================================================================
  const meridianSow = [
    'Northstar Product Studio will deliver a scoped web platform re-architecture for Meridian FinTech covering twelve (12) authenticated application screens, an SSO-ready API gateway, and a tokenized React component library.',
    'Deliverables & Milestones: Phase 1 Technical Architecture Blueprint & Figma Design Tokens; Phase 2 Core Account Ledger, Permissions Matrix, and Real-Time Reporting Modules; Phase 3 Automated End-to-End Test Suite and Staging Cutover Runbook.',
    'Revision Cap: Each milestone includes up to two (2) consolidated rounds of revisions submitted in a single feedback log. Additional rounds require a signed Change Order.',
    'Out-of-Scope Exclusions: Native iOS/Android apps, legacy Oracle ERP data migration, third-party penetration testing vendor fees, and ongoing post-launch feature development beyond the 14-day post-launch defect warranty are explicitly excluded.',
    'Payment Schedule: 40% upfront deposit ($16,800) upon SOW execution, 35% ($14,700) upon Phase 2 staging deployment, and 25% ($10,500) due Net 15 upon final acceptance.',
    'Change-Order & Overage Rate: Any out-of-scope work or additional hours outside the 240-hour budget require a written Change Order approved via the ScopeLock portal and billed at $165/hr or an agreed fixed fee.',
    'Acceptance Criteria & Sign-Off Window: Client has five (5) business days to review each milestone deliverable against the documented acceptance criteria; deliverables are deemed approved if no written defect list is submitted within that window.',
  ].join('\n\n');

  const meridianAnalysis = analyzeScope({
    text: meridianSow,
    revisionCap: 2,
    hasExclusions: true,
    hasPaymentSchedule: true,
    hasChangeRate: true,
  });

  const p1Id = Number(
    insertProject.run(
      userId,
      'Meridian FinTech — Web Platform Re-Architecture',
      'Maya Lin',
      'maya@meridianfintech.co',
      'Meridian FinTech',
      'active',
      42000,
      'USD',
      165,
      240,
      168,
      2,
      1,
      meridianSow,
      meridianAnalysis.score,
      meridianAnalysis.grade,
      meridianAnalysis.riskLevel,
      '2026-10-12',
      '2027-01-22'
    ).lastInsertRowid
  );

  [
    ['Technical Architecture Blueprint & API Contract', 'OpenAPI 3.1 spec, auth topology, and component architecture RFC.', 'approved', '2026-10-30', 1],
    ['Design System Tokenization (12 Core Views)', 'Accessible UI primitives, data tables, and responsive layouts.', 'approved', '2026-11-18', 2],
    ['Ledger, Permissions Matrix & Reporting Modules', 'Production frontend + Node API integration for treasury operations.', 'in_progress', '2026-12-22', 3],
    ['QA Regression Suite & Production Cutover Runbook', 'Playwright critical-path suite and zero-downtime deployment guide.', 'pending', '2027-01-20', 4],
  ].forEach((d) => insertDeliverable.run(p1Id, ...d));

  [
    'Native iOS and Android mobile applications',
    'Legacy Oracle ERP schema remediation or historical ledger backfills',
    'Third-party SOC 2 auditor or external pen-test vendor fees',
    'Post-launch feature enhancements beyond the 14-day defect warranty',
  ].forEach((item) => insertExclusion.run(p1Id, item));

  [
    ['Kickoff Deposit (40%)', 40, 16800, '2026-10-12', 'paid'],
    ['Phase 2 Staging Delivery (35%)', 35, 14700, '2026-12-22', 'invoiced'],
    ['Final Acceptance & Handover (25%)', 25, 10500, '2027-01-22', 'upcoming'],
  ].forEach((m) => insertMilestone.run(p1Id, ...m));

  // Meridian CO-001 (Approved with SHA-256 tamper-evident hash)
  const mCo1DecidedAt = '2026-11-24T16:42:10.000Z';
  const mCo1Res = insertChangeOrder.run(
    p1Id,
    'CO-001',
    'SOC 2 Audit Log Viewer & RBAC CSV Export Module',
    'Add an immutable admin audit log viewer with filterable actor/action search, date-range pagination, and signed CSV export for Meridian FinTech Q1 SOC 2 Type II readiness.',
    'Requested by Meridian security counsel after Phase 1 sign-off; not part of the original 12-screen SOW.',
    40,
    6800,
    7,
    'approved',
    'portal_meridian_co001_signed',
    'Maya Lin',
    'maya@meridianfintech.co',
    'VP of Product',
    'Approved — critical for our Q1 SOC 2 audit window. Please prioritize export filtering.',
    mCo1DecidedAt,
    null
  );
  const mCo1Id = Number(mCo1Res.lastInsertRowid);
  const mCo1Hash = computeApprovalHash({
    changeOrderId: mCo1Id,
    code: 'CO-001',
    projectId: p1Id,
    title: 'SOC 2 Audit Log Viewer & RBAC CSV Export Module',
    impactFee: 6800,
    impactHours: 40,
    decision: 'approved',
    signerName: 'Maya Lin',
    signerEmail: 'maya@meridianfintech.co',
    decidedAt: mCo1DecidedAt,
  });
  db.prepare('UPDATE change_orders SET approval_hash = ? WHERE id = ?').run(mCo1Hash, mCo1Id);

  // Meridian CO-002 (Pending client approval with predictable demo token!)
  const mCo2Res = insertChangeOrder.run(
    p1Id,
    'CO-002',
    'Multi-Currency Treasury Dashboard & Live FX Feed',
    'Extend the reporting module to support EUR, GBP, and SGD treasury balances with daily ECB/OpenExchange FX normalization, historical currency conversion tooltips, and dual-currency PDF summary snapshots.',
    'Meridian opened a London entity mid-engagement and requested multi-currency reporting prior to January launch.',
    25,
    4200,
    5,
    'pending',
    DEMO_PORTAL_TOKEN,
    null,
    null,
    null,
    null,
    null,
    null
  );
  const mCo2Id = Number(mCo2Res.lastInsertRowid);

  logAudit(db, {
    userId,
    projectId: p1Id,
    actor: 'Aarav Mehta',
    action: 'project.created',
    details: { title: 'Meridian FinTech — Web Platform Re-Architecture', clarityScore: meridianAnalysis.score },
  });
  logAudit(db, {
    userId,
    projectId: p1Id,
    changeOrderId: mCo1Id,
    actor: 'Maya Lin',
    action: 'change_order.client_approved',
    details: { code: 'CO-001', impactFee: 6800, approvalHash: mCo1Hash },
  });
  logAudit(db, {
    userId,
    projectId: p1Id,
    changeOrderId: mCo2Id,
    actor: 'Aarav Mehta',
    action: 'change_order.created',
    details: { code: 'CO-002', impactFee: 4200, portalToken: DEMO_PORTAL_TOKEN },
  });

  // =========================================================================
  // PROJECT 2: Kestrel Robotics — Brand Identity & Documentation Portal
  // Deliberately high-risk SOW (~40 score) to showcase Risk Analyzer & Auto-Harden!
  // =========================================================================
  const kestrelSow = [
    'Northstar Product Studio will create a brand identity system and developer documentation portal for Kestrel Robotics including logo concepts, typography, diagrams, marketing banners, etc.',
    'The engagement includes unlimited revisions during the design phase, plus minor tweaks as needed before launch. Exact SDK documentation page counts and interactive diagram specs are TBD and will be handled on a best effort basis.',
    'Payment: 50% deposit due upon kickoff and 50% upon launch.',
  ].join('\n\n');

  const kestrelAnalysis = analyzeScope({
    text: kestrelSow,
    revisionCap: 0,
    hasExclusions: false,
    hasPaymentSchedule: true,
    hasChangeRate: false,
  });

  const p2Id = Number(
    insertProject.run(
      userId,
      'Kestrel Robotics — Brand Identity & Documentation Portal',
      'Daniel Okafor',
      'daniel@kestrelrobotics.io',
      'Kestrel Robotics',
      'active',
      18500,
      'USD',
      165,
      110,
      92,
      0,
      4,
      kestrelSow,
      kestrelAnalysis.score,
      kestrelAnalysis.grade,
      kestrelAnalysis.riskLevel,
      '2026-11-02',
      '2026-12-30'
    ).lastInsertRowid
  );

  [
    ['Brand Identity & Visual Guidelines', 'Logo system, technical color palette, and hardware photography framing.', 'approved', '2026-11-20', 1],
    ['Developer Documentation Portal Theme', 'Searchable MDX docs layout with API reference templates.', 'in_review', '2026-12-18', 2],
    ['Robotics Architecture Diagrams & Launch Kit', '10 isometric hardware diagrams and investor deck templates.', 'in_progress', '2026-12-29', 3],
  ].forEach((d) => insertDeliverable.run(p2Id, ...d));

  // Intentionally leave exclusions empty on Kestrel so `!hasExclusions` flags high risk!
  [
    ['Kickoff Deposit (50%)', 50, 9250, '2026-11-02', 'paid'],
    ['Launch Balance (50%)', 50, 9250, '2026-12-30', 'upcoming'],
  ].forEach((m) => insertMilestone.run(p2Id, ...m));

  const kCo1Res = insertChangeOrder.run(
    p2Id,
    'CO-001',
    'Interactive Hardware Spec Configurator & WebGL CAD Embeds',
    'Build an interactive actuator payload configurator and embed three lightweight WebGL CAD previews inside the documentation portal.',
    'Client hardware team requested interactive 3D spec comparisons after seeing initial static diagrams; requires dedicated engineering sprint.',
    20,
    3300,
    4,
    'pending',
    'portal_kestrel_co001_demo',
    null,
    null,
    null,
    null,
    null,
    null
  );
  const kCo1Id = Number(kCo1Res.lastInsertRowid);

  logAudit(db, {
    userId,
    projectId: p2Id,
    actor: 'Aarav Mehta',
    action: 'project.created',
    details: { title: 'Kestrel Robotics — Brand Identity & Documentation Portal', clarityScore: kestrelAnalysis.score },
  });
  logAudit(db, {
    userId,
    projectId: p2Id,
    changeOrderId: kCo1Id,
    actor: 'Aarav Mehta',
    action: 'change_order.created',
    details: { code: 'CO-001', impactFee: 3300, portalToken: 'portal_kestrel_co001_demo' },
  });

  // =========================================================================
  // PROJECT 3: Solstice Health — Mobile Onboarding Audit & Design System
  // =========================================================================
  const solsticeSow = [
    'Northstar Product Studio will execute a scoped mobile onboarding UX audit and Figma design system for Solstice Health covering sixteen (16) patient registration screens and thirty-two (32) reusable mobile components.',
    'Deliverables & Milestones: Milestone 1 Funnel Drop-Off Diagnostic Report; Milestone 2 Clickable Onboarding Prototype; Milestone 3 Production Figma Design System & Engineering Handoff Spec.',
    'Revision Cap: Two (2) consolidated rounds of revisions are included per milestone. Additional rounds require a signed Change Order.',
    'Out-of-Scope Exclusions: HIPAA backend infrastructure changes, native Swift/Kotlin implementation, clinical copywriting, and app store submission management are explicitly excluded.',
    'Payment Schedule: 50% upfront deposit ($13,000) upon signing, 25% ($6,500) upon prototype approval, and 25% ($6,500) due Net 15 upon final handoff.',
    'Change-Order & Overage Rate: Out-of-scope work requires a written Change Order approved in advance and billed at $165/hr.',
    'Acceptance Criteria & Sign-Off Window: Client shall review each deliverable within five (5) business days; deliverables are deemed approved if no written defect list against agreed acceptance criteria is received within that window.',
  ].join('\n\n');

  const solsticeAnalysis = analyzeScope({
    text: solsticeSow,
    revisionCap: 2,
    hasExclusions: true,
    hasPaymentSchedule: true,
    hasChangeRate: true,
  });

  const p3Id = Number(
    insertProject.run(
      userId,
      'Solstice Health — Mobile Onboarding Audit & Design System',
      'Priya Nair',
      'priya@solsticehealth.org',
      'Solstice Health',
      'completed',
      26000,
      'USD',
      165,
      150,
      144,
      2,
      2,
      solsticeSow,
      solsticeAnalysis.score,
      solsticeAnalysis.grade,
      solsticeAnalysis.riskLevel,
      '2026-08-10',
      '2026-10-15'
    ).lastInsertRowid
  );

  [
    ['Patient Funnel Drop-Off Diagnostic Audit', 'Heuristic review + analytics teardown across 16 onboarding screens.', 'approved', '2026-08-28', 1],
    ['Interactive Mobile Onboarding Prototype', 'Validated Figma prototype covering insurance card scan & consent.', 'approved', '2026-09-18', 2],
    ['Tokenized Mobile Design System (32 Components)', 'Light/dark tokens, spacing scales, and accessibility annotations.', 'approved', '2026-10-08', 3],
    ['Engineering Handoff Workshop & Spec Pack', 'Recorded walkthrough + developer redlines for iOS and Android teams.', 'approved', '2026-10-15', 4],
  ].forEach((d) => insertDeliverable.run(p3Id, ...d));

  [
    'Native Swift/Kotlin frontend implementation',
    'HIPAA backend compliance remediation or EHR integrations',
    'Clinical legal copywriting and Spanish translation',
  ].forEach((item) => insertExclusion.run(p3Id, item));

  [
    ['Kickoff Deposit (50%)', 50, 13000, '2026-08-10', 'paid'],
    ['Prototype Sign-Off (25%)', 25, 6500, '2026-09-18', 'paid'],
    ['Final Design System Handoff (25%)', 25, 6500, '2026-10-15', 'paid'],
  ].forEach((m) => insertMilestone.run(p3Id, ...m));

  const sCo1DecidedAt = '2026-10-02T19:15:40.000Z';
  const sCo1Res = insertChangeOrder.run(
    p3Id,
    'CO-001',
    'WCAG 2.2 AA Contrast Remediation & Screen-Reader Spec',
    'Expand component documentation with WCAG 2.2 AA high-contrast tokens, VoiceOver/TalkBack focus order annotations, and dynamic-type scaling specs across all 16 screens.',
    'Added to satisfy enterprise payer accessibility procurement checklist prior to Q4 pilot.',
    18,
    2950,
    3,
    'approved',
    'portal_solstice_co001_signed',
    'Priya Nair',
    'priya@solsticehealth.org',
    'Head of Digital Health',
    'Signed off. Thank you for turning around the WCAG 2.2 spec quickly.',
    sCo1DecidedAt,
    null
  );
  const sCo1Id = Number(sCo1Res.lastInsertRowid);
  const sCo1Hash = computeApprovalHash({
    changeOrderId: sCo1Id,
    code: 'CO-001',
    projectId: p3Id,
    title: 'WCAG 2.2 AA Contrast Remediation & Screen-Reader Spec',
    impactFee: 2950,
    impactHours: 18,
    decision: 'approved',
    signerName: 'Priya Nair',
    signerEmail: 'priya@solsticehealth.org',
    decidedAt: sCo1DecidedAt,
  });
  db.prepare('UPDATE change_orders SET approval_hash = ? WHERE id = ?').run(sCo1Hash, sCo1Id);

  logAudit(db, {
    userId,
    projectId: p3Id,
    changeOrderId: sCo1Id,
    actor: 'Priya Nair',
    action: 'change_order.client_approved',
    details: { code: 'CO-001', impactFee: 2950, approvalHash: sCo1Hash },
  });
}

/**
 * Initializes and returns a configured SQLite DatabaseSync instance.
 *
 * @param {string} [customDbPath]
 */
export function initDb(customDbPath) {
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  const defaultDbPath = isServerless
    ? path.join(os.tmpdir(), 'scopelock.db')
    : path.join(ROOT_DIR, 'data', 'scopelock.db');
  const dbPath = customDbPath || process.env.SCOPELOCK_DB || defaultDbPath;
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  createSchema(db);
  seedDatabase(db);
  return db;
}

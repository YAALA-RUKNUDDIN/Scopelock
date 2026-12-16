#!/usr/bin/env node
/**
 * ScopeLock CLI — Zero-dependency Node.js 22 CLI for deterministic SOW risk
 * auditing, project/dashboard inspection, change-order creation, and
 * strictly draft-only Gmail approval workflows.
 *
 * Environment variables:
 *   SCOPELOCK_URL      Base URL (default: http://localhost:3456)
 *   SCOPELOCK_API_KEY  Bearer API key (default: sl_live_demo_northstar_2026)
 *   NO_COLOR           Set to disable ANSI colors
 */

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const BASE_URL = (process.env.SCOPELOCK_URL || 'http://localhost:3456').replace(/\/+$/, '');
const API_KEY = process.env.SCOPELOCK_API_KEY || 'sl_live_demo_northstar_2026';
const USE_COLOR = process.stdout.isTTY && !('NO_COLOR' in process.env);

const c = {
  reset: (s) => (USE_COLOR ? `\x1b[0m${s}\x1b[0m` : String(s)),
  bold: (s) => (USE_COLOR ? `\x1b[1m${s}\x1b[0m` : String(s)),
  dim: (s) => (USE_COLOR ? `\x1b[2m${s}\x1b[0m` : String(s)),
  red: (s) => (USE_COLOR ? `\x1b[31m${s}\x1b[0m` : String(s)),
  green: (s) => (USE_COLOR ? `\x1b[32m${s}\x1b[0m` : String(s)),
  yellow: (s) => (USE_COLOR ? `\x1b[33m${s}\x1b[0m` : String(s)),
  blue: (s) => (USE_COLOR ? `\x1b[34m${s}\x1b[0m` : String(s)),
  cyan: (s) => (USE_COLOR ? `\x1b[36m${s}\x1b[0m` : String(s)),
  magenta: (s) => (USE_COLOR ? `\x1b[35m${s}\x1b[0m` : String(s)),
};

function colorScore(score, max = 100) {
  if (score == null || Number.isNaN(Number(score))) return c.dim('N/A');
  const n = Number(score);
  const ratio = max > 0 ? n / max : 0;
  const label = `${n}/${max}`;
  if (ratio >= 0.8) return c.green(c.bold(label));
  if (ratio >= 0.55) return c.yellow(c.bold(label));
  return c.red(c.bold(label));
}

function colorSeverity(sev = 'medium') {
  const s = String(sev).toUpperCase();
  if (s === 'CRITICAL' || s === 'HIGH') return c.red(c.bold(`[${s}]`));
  if (s === 'MEDIUM' || s === 'WARN' || s === 'WARNING') return c.yellow(c.bold(`[${s}]`));
  return c.cyan(`[${s}]`);
}

function formatMoney(val) {
  const n = Number(val ?? 0);
  if (Number.isNaN(n)) return '$0';
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function pad(str, len, alignRight = false) {
  const plain = String(str ?? '').replace(/\x1b\[[0-9;]*m/g, '');
  const diff = Math.max(0, len - plain.length);
  return alignRight ? ' '.repeat(diff) + str : str + ' '.repeat(diff);
}

function printTable(headers, rows, alignments = []) {
  const widths = headers.map((h, i) => {
    const cellWidths = rows.map((r) => String(r[i] ?? '').replace(/\x1b\[[0-9;]*m/g, '').length);
    return Math.max(String(h).length, ...cellWidths);
  });
  const headerLine = headers.map((h, i) => c.bold(pad(h, widths[i], alignments[i] === 'right'))).join('  ');
  const sepLine = widths.map((w) => c.dim('─'.repeat(w))).join('  ');
  console.log(headerLine);
  console.log(sepLine);
  for (const row of rows) {
    console.log(row.map((cell, i) => pad(String(cell ?? ''), widths[i], alignments[i] === 'right')).join('  '));
  }
}

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg === '-h') {
      flags.help = true;
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

async function apiRequest(path, { method = 'GET', body, auth = true } = {}) {
  const url = `${BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
  const headers = { Accept: 'application/json' };
  if (auth && API_KEY) {
    headers.Authorization = `Bearer ${API_KEY}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let res;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    throw new Error(
      `Cannot connect to ScopeLock API at ${BASE_URL} (${err.cause?.code || err.message}). Is the server running? Try: npm start`
    );
  }

  const rawText = await res.text();
  let data = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = { raw: rawText };
  }

  if (!res.ok) {
    const detail = data?.error || data?.message || rawText || res.statusText;
    const err = new Error(`HTTP ${res.status} ${method} ${path}: ${detail}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

function showHelp() {
  console.log(`
${c.bold(c.cyan('ScopeLock CLI'))} — SOW Risk Auditing, Change Orders & Draft-Only Client Approval

${c.bold('USAGE')}
  scopelock <command> [arguments] [options]

${c.bold('COMMANDS')}
  ${c.green('audit')} <file> | --text "..." [--harden] [--json]
      Run deterministic 19-rule SOW risk analysis via POST /api/analyze.

  ${c.green('dashboard')} [--json]
      Fetch agency margin & scope metrics via GET /api/dashboard.

  ${c.green('projects')} [--json]
      List all ScopeLock projects with clarity scores and contract values.

  ${c.green('change-order')} <projectId> --title "..." --cost <n> --hours <n> --days <n> [--by "..."] [--desc "..."] [--json]
      Create a structured change order and print the shareable Client Portal URL.

  ${c.green('draft-email')} <projectId> [--to email] [--subject "..."] [--change-order <id>] [--json]
      Generate a strictly draft-only client approval email via POST /api/integrations/gmail/draft.

${c.bold('ENVIRONMENT')}
  SCOPELOCK_URL      API base URL (default: http://localhost:3456)
  SCOPELOCK_API_KEY  Bearer API key (default: sl_live_demo_northstar_2026)
  NO_COLOR           Disable ANSI terminal colors
`);
}

async function cmdAudit(positionals, flags) {
  let text = typeof flags.text === 'string' ? flags.text : '';
  let sourceLabel = 'inline text';

  if (!text) {
    const filePath = positionals[0];
    if (!filePath) {
      throw new Error('Missing SOW input. Usage: scopelock audit <file> [--harden] OR scopelock audit --text "..." [--harden]');
    }
    const absPath = resolve(filePath);
    sourceLabel = absPath;
    text = await readFile(absPath, 'utf8');
  }

  const wantHarden = Boolean(flags.harden);
  const data = await apiRequest('/api/analyze', {
    method: 'POST',
    body: { text, sowText: text, harden: wantHarden },
    auth: false,
  });

  if (flags.json) {
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  const score = data.score ?? data.clarityScore ?? data.clarity_score ?? 0;
  const grade = data.grade ?? (score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 65 ? 'C' : score >= 45 ? 'D' : 'F');
  const riskLevel = data.riskLevel ?? data.risk_level ?? (score >= 80 ? 'low' : score >= 65 ? 'moderate' : 'high');
  const findings = data.findings ?? data.issues ?? data.risks ?? [];
  const categories = data.categories ?? data.categoryScores ?? data.breakdown ?? null;

  console.log('');
  console.log(c.bold(c.cyan('ScopeLock SOW Clarity Audit')));
  console.log(c.dim(`Source: ${sourceLabel}`));
  console.log(c.dim('─'.repeat(60)));
  console.log(
    `Clarity Score : ${colorScore(score, 100)}   Grade: ${c.bold(String(grade))}   Risk: ${c.bold(String(riskLevel).toUpperCase())}`
  );
  console.log(`Findings      : ${c.bold(String(findings.length))}`);
  if (data.summary) {
    console.log(`${c.dim('Summary       :')} ${data.summary}`);
  }

  if (categories) {
    console.log('');
    console.log(c.bold('Category Breakdown'));
    const findingCounts = findings.reduce((acc, f) => {
      const k = String(f.category || 'general').toLowerCase();
      acc[k] = (acc[k] || 0) + 1;
      return acc;
    }, {});

    const catRows = [];
    if (Array.isArray(categories)) {
      for (const item of categories) {
        const name = item.name ?? item.category ?? 'Unknown';
        const val = Number(item.score ?? item.value ?? 0);
        const max = Number(item.max ?? item.maxScore ?? 25);
        const count = item.findings ?? item.count ?? findingCounts[name.toLowerCase()] ?? 0;
        catRows.push([name, colorScore(val, max), String(count)]);
      }
    } else if (typeof categories === 'object') {
      const catKeys = Object.keys(categories);
      const inferredMax = catKeys.length === 4 ? 25 : 100;
      for (const [k, v] of Object.entries(categories)) {
        const label = k.charAt(0).toUpperCase() + k.slice(1);
        if (v && typeof v === 'object') {
          const val = Number(v.score ?? v.value ?? 0);
          const max = Number(v.max ?? v.maxScore ?? inferredMax);
          const count = v.count ?? v.findings ?? findingCounts[k.toLowerCase()] ?? 0;
          catRows.push([label, colorScore(val, max), String(count)]);
        } else {
          const val = Number(v ?? 0);
          catRows.push([label, colorScore(val, inferredMax), String(findingCounts[k.toLowerCase()] ?? 0)]);
        }
      }
    }
    if (catRows.length > 0) {
      printTable(['Category', 'Score', 'Flags'], catRows, ['left', 'right', 'right']);
    }
  }

  if (findings.length > 0) {
    console.log('');
    console.log(c.bold('Risk Findings'));
    findings.forEach((f, idx) => {
      const sev = f.severity ?? f.level ?? 'medium';
      const cat = f.category ?? 'general';
      const title = f.title ?? f.rule ?? f.message ?? 'Ambiguous clause detected';
      const match = f.phrase ?? f.match ?? f.matchedText ?? f.excerpt ?? '';
      const fix = f.suggestedRewrite ?? f.suggestion ?? f.recommendation ?? f.hardenedClause ?? f.fix ?? '';
      console.log(`  ${idx + 1}. ${colorSeverity(sev)} ${c.bold(title)} ${c.dim(`(${cat})`)}`);
      if (match) console.log(`     ${c.dim('Matched:')} "${match}"`);
      if (f.explanation || (f.message && f.message !== title)) {
        console.log(`     ${c.dim('Why    :')} ${f.explanation || f.message}`);
      }
      if (fix) console.log(`     ${c.green('Fix    :')} ${fix}`);
    });
  } else {
    console.log('');
    console.log(c.green('✓ No scope-creep ambiguity flags detected.'));
  }

  if (wantHarden) {
    const hardened = data.hardenedText ?? data.hardened_text ?? data.hardenedSow ?? data.hardened;
    console.log('');
    console.log(c.bold(c.magenta('Hardened SOW Output')));
    console.log(c.dim('─'.repeat(60)));
    if (hardened) {
      console.log(hardened);
    } else {
      console.log(c.dim('(API did not return a hardened SOW text block for this input.)'));
    }
  }
  console.log('');
}

async function cmdDashboard(flags) {
  const data = await apiRequest('/api/dashboard', { method: 'GET', auth: true });

  if (flags.json) {
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  const metrics = data.metrics ?? data.summary ?? data.stats ?? data;
  const orgName =
    data.user?.agencyName ??
    data.workspace?.name ??
    data.organization?.name ??
    data.agencyName ??
    'ScopeLock Studio';

  console.log('');
  console.log(c.bold(c.cyan(`ScopeLock Dashboard — ${orgName}`)));
  console.log(c.dim(`Endpoint: ${BASE_URL}/api/dashboard`));
  console.log('');

  const projects = data.projects ?? [];
  const totalProjects =
    metrics.totalProjects ?? metrics.activeProjects ?? (Array.isArray(projects) ? projects.length : 0);
  const activeProjects = metrics.activeProjects ?? totalProjects;
  const atRiskProjects = metrics.atRiskProjects ?? 0;
  const avgClarity =
    metrics.averageClarityScore ?? metrics.avgClarityScore ?? null;
  const totalContract =
    metrics.totalContractValue ?? 0;
  const approvedValue =
    metrics.approvedChangeOrderRevenue ??
    metrics.approvedCoValue ??
    metrics.approvedChangeOrderValue ??
    0;
  const pendingValue =
    metrics.pendingChangeOrderRevenue ??
    metrics.pendingCoValue ??
    metrics.pendingChangeOrderValue ??
    0;
  const totalProtected =
    metrics.totalProtectedRevenue ?? (Number(totalContract) + Number(approvedValue));
  const pendingCount =
    metrics.pendingChangeOrdersCount ?? metrics.pendingChangeOrders ?? 0;
  const approvedCount =
    metrics.approvedChangeOrdersCount ?? metrics.approvedChangeOrders ?? 0;
  const hoursUtil = metrics.hoursUtilizationPct;

  const summaryRows = [
    ['Projects (Active / Total)', `${activeProjects} / ${totalProjects}${atRiskProjects > 0 ? c.yellow(` (${atRiskProjects} at risk)`) : ''}`],
    ['Avg Clarity Score', colorScore(avgClarity, 100)],
    ['Base Contract Value', formatMoney(totalContract)],
    ['Approved CO Revenue', c.green(formatMoney(approvedValue))],
    ['Total Protected Revenue', c.green(c.bold(formatMoney(totalProtected)))],
    ['Pending CO Value (Awaiting Sign-Off)', c.yellow(formatMoney(pendingValue))],
    ['Change Orders (Approved / Pending)', `${c.green(String(approvedCount))} / ${c.yellow(String(pendingCount))}`],
    ...(hoursUtil != null ? [['Hours Utilization', `${hoursUtil}% (${metrics.totalLoggedHours ?? 0}/${metrics.totalBudgetedHours ?? 0} hrs)`]] : []),
  ];

  printTable(['Metric', 'Value'], summaryRows, ['left', 'right']);

  if (Array.isArray(projects) && projects.length > 0) {
    console.log('');
    console.log(c.bold('Projects Overview'));
    const projRows = projects.map((p) => [
      String(p.id),
      p.title ?? p.name ?? 'Untitled',
      p.clientCompany ? `${p.clientName} (${p.clientCompany})` : (p.clientName ?? p.client ?? '-'),
      colorScore(p.clarityScore ?? p.clarity_score, 100),
      formatMoney(p.totalContractValue ?? p.contractValue ?? p.baseFee ?? 0),
      String(p.status ?? 'active'),
    ]);
    printTable(
      ['ID', 'Project', 'Client', 'Clarity', 'Contract Value', 'Status'],
      projRows,
      ['left', 'left', 'left', 'right', 'right', 'left']
    );
  }
  console.log('');
}

async function cmdProjects(flags) {
  let data;
  try {
    data = await apiRequest('/api/projects', { method: 'GET', auth: true });
  } catch (err) {
    if (err.status === 404) {
      const dash = await apiRequest('/api/dashboard', { method: 'GET', auth: true });
      data = dash.projects ?? [];
    } else {
      throw err;
    }
  }

  if (flags.json) {
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  const projects = Array.isArray(data) ? data : (data.projects ?? data.data ?? []);
  console.log('');
  console.log(c.bold(c.cyan(`ScopeLock Projects (${projects.length})`)));
  console.log('');

  if (projects.length === 0) {
    console.log(c.dim('No projects found.'));
    return;
  }

  const rows = projects.map((p) => [
    String(p.id),
    p.title ?? p.name ?? 'Untitled',
    p.clientName ?? p.client_name ?? p.client ?? '-',
    colorScore(p.clarityScore ?? p.clarity_score, 100),
    formatMoney(p.baseFee ?? p.base_fee ?? 0),
    formatMoney(p.totalContractValue ?? p.contractValue ?? p.baseFee ?? 0),
    String(p.changeOrdersCount ?? p.changeOrderCount ?? (Array.isArray(p.changeOrders) ? p.changeOrders.length : '-')),
    String(p.status ?? 'active'),
  ]);

  printTable(
    ['ID', 'Project', 'Client', 'Clarity', 'Base Fee', 'Total Contract', 'COs', 'Status'],
    rows,
    ['left', 'left', 'left', 'right', 'right', 'right', 'right', 'left']
  );
  console.log('');
}

async function cmdChangeOrder(positionals, flags) {
  const projectId = positionals[0] || flags.project || flags['project-id'];
  if (!projectId) {
    throw new Error(
      'Missing <projectId>. Usage: scopelock change-order <projectId> --title "..." --cost 2500 --hours 15 --days 3 [--by "Client"] [--desc "..."]'
    );
  }
  const title = flags.title;
  if (!title) {
    throw new Error('Missing required flag --title "..."');
  }

  const cost = Number(flags.cost ?? 0);
  const hours = Number(flags.hours ?? 0);
  const days = Number(flags.days ?? 0);
  if ([cost, hours, days].some((n) => Number.isNaN(n))) {
    throw new Error('--cost, --hours, and --days must be valid numbers.');
  }

  const requestedBy = flags.by ?? flags['requested-by'] ?? 'Client Stakeholder';
  const description = flags.desc ?? flags.description ?? `Out-of-scope addition: ${title}`;
  const rationale = flags.rationale ?? `Requested by ${requestedBy}`;

  const payload = {
    projectId: Number.isNaN(Number(projectId)) ? projectId : Number(projectId),
    title,
    description,
    rationale,
    impactFee: cost,
    impactHours: hours,
    impactDays: days,
    cost,
    hours,
    days,
    requestedBy,
  };

  let data;
  try {
    data = await apiRequest(`/api/projects/${encodeURIComponent(projectId)}/change-orders`, {
      method: 'POST',
      body: payload,
      auth: true,
    });
  } catch (err) {
    if (err.status === 404) {
      data = await apiRequest('/api/change-orders', {
        method: 'POST',
        body: payload,
        auth: true,
      });
    } else {
      throw err;
    }
  }

  if (flags.json) {
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  const co = data.changeOrder ?? data.change_order ?? data;
  const token = co.portalToken ?? co.portal_token ?? co.approvalToken ?? data.portalToken ?? data.token;
  const rawPortalUrl = data.portalUrl ?? data.portal_url ?? co.portalUrl ?? co.portal_url ?? (token ? `/portal/${token}` : null);
  const fullPortalUrl = rawPortalUrl
    ? rawPortalUrl.startsWith('http')
      ? rawPortalUrl
      : `${BASE_URL}${rawPortalUrl.startsWith('/') ? rawPortalUrl : `/${rawPortalUrl}`}`
    : `${BASE_URL}/portal/${co.id}`;

  console.log('');
  console.log(c.green(c.bold('✓ Change Order Created')));
  console.log(c.dim('─'.repeat(60)));
  console.log(`Change Order     : ${c.bold(co.code ? `${co.code} (ID #${co.id})` : `#${co.id ?? '-'}`)}`);
  console.log(`Project ID       : ${co.projectId ?? projectId}`);
  console.log(`Title            : ${co.title ?? title}`);
  console.log(
    `Impact Delta     : ${c.yellow(formatMoney(co.impactFee ?? cost))}  |  +${co.impactHours ?? hours} hrs  |  +${co.impactDays ?? days} days`
  );
  console.log(`Requested By     : ${requestedBy}`);
  console.log(`Status           : ${c.cyan(String(co.status ?? 'pending'))}`);
  console.log('');
  console.log(c.bold('Shareable Client Approval Portal URL:'));
  console.log(`  ${c.cyan(c.bold(fullPortalUrl))}`);
  console.log('');
}

async function cmdDraftEmail(positionals, flags) {
  const projectId = positionals[0] || flags.project || flags['project-id'];
  if (!projectId) {
    throw new Error('Missing <projectId>. Usage: scopelock draft-email <projectId> [--to email] [--subject "..."]');
  }

  // Fetch project details so recipient, subject, pending CO, and Client Portal URL are populated cleanly
  const detail = await apiRequest(`/api/projects/${encodeURIComponent(projectId)}`, {
    method: 'GET',
    auth: true,
  });
  const project = detail.project ?? detail;
  const changeOrders = Array.isArray(project.changeOrders) ? project.changeOrders : [];

  const targetCo = flags['change-order']
    ? changeOrders.find((co) => String(co.id) === String(flags['change-order']) || String(co.code) === String(flags['change-order']))
    : changeOrders.find((co) => co.status === 'pending') ?? changeOrders[0] ?? null;

  const to = flags.to || project.clientEmail;
  if (!to) {
    throw new Error('Could not determine recipient email. Pass --to client@example.com.');
  }

  const subject =
    flags.subject ||
    (targetCo
      ? `ScopeLock Change Order Approval (${targetCo.code}) — ${project.title}`
      : `ScopeLock SOW Baseline & Scope Summary — ${project.title}`);

  const portalUrl = targetCo?.portalUrl
    ? targetCo.portalUrl.startsWith('http')
      ? targetCo.portalUrl
      : `${BASE_URL}${targetCo.portalUrl}`
    : null;

  const bodyLines = [
    `Hi ${project.clientName || 'there'},`,
    '',
    targetCo
      ? `We have prepared Change Order **${targetCo.code}: ${targetCo.title}** for **${project.title}** for your review and sign-off.`
      : `Here is the current scope baseline summary for **${project.title}**.`,
    '',
    `- **Project:** ${project.title}`,
    `- **Scope Clarity Score:** ${project.clarityScore ?? 'N/A'}/100`,
    `- **Base Contract Value:** ${formatMoney(project.baseFee)}`,
  ];

  if (targetCo) {
    bodyLines.push(
      `- **Change Order:** ${targetCo.code} — ${targetCo.title}`,
      `- **Commercial Impact:** ${formatMoney(targetCo.impactFee)} (+${targetCo.impactHours} hrs, +${targetCo.impactDays} days)`,
      `- **Summary:** ${targetCo.description}`,
      '',
      `Please review and record your approval directly in the ScopeLock Client Portal:`,
      portalUrl
    );
  }

  bodyLines.push('', 'Best regards,', 'ScopeLock Delivery Team');
  const bodyMarkdown = flags.body || bodyLines.join('\n');

  const payload = {
    projectId: Number.isNaN(Number(projectId)) ? projectId : Number(projectId),
    ...(targetCo?.id ? { changeOrderId: targetCo.id } : {}),
    to,
    subject,
    bodyMarkdown,
  };

  const data = await apiRequest('/api/integrations/gmail/draft', {
    method: 'POST',
    body: payload,
    auth: true,
  });

  if (flags.json) {
    console.log(JSON.stringify({ ...data, portalUrl, bodyMarkdown }, null, 2));
    return;
  }

  const recipient = data.recipient ?? to;
  const mode = data.mode ?? 'draft_only';

  console.log('');
  console.log(c.green(c.bold('✓ Gmail Draft Created (Draft-Only — Not Sent)')));
  console.log(c.dim('─'.repeat(60)));
  console.log(`Safety Mode : ${c.yellow(`${mode} (requires human review before sending)`)}`);
  if (data.dryRun) console.log(`Dry Run     : ${c.dim('true (SCOPELOCK_GMAIL_DRY_RUN=1)')}`);
  console.log(`To          : ${recipient}`);
  console.log(`Subject     : ${data.subject ?? subject}`);
  if (portalUrl) {
    console.log(`Portal URL  : ${c.cyan(portalUrl)}`);
  }
  if (data.cliOutput) {
    console.log(`Gmail CLI   : ${c.dim(data.cliOutput)}`);
  }
  console.log('');
  console.log(c.bold('Draft Preview'));
  console.log(c.dim('─'.repeat(60)));
  console.log(bodyMarkdown);
  console.log('');
}

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const cmd = positionals[0];

  if (!cmd || flags.help || cmd === 'help') {
    showHelp();
    process.exit(0);
  }

  const rest = positionals.slice(1);

  switch (cmd) {
    case 'audit':
      await cmdAudit(rest, flags);
      break;
    case 'dashboard':
      await cmdDashboard(flags);
      break;
    case 'projects':
      await cmdProjects(flags);
      break;
    case 'change-order':
      await cmdChangeOrder(rest, flags);
      break;
    case 'draft-email':
      await cmdDraftEmail(rest, flags);
      break;
    default:
      console.error(c.red(`Unknown command: "${cmd}"`));
      showHelp();
      process.exit(1);
  }
}

main().catch((err) => {
  console.error(c.red(`Error: ${err.message}`));
  process.exit(1);
});

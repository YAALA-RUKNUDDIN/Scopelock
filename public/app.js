/* ==========================================================================
   ScopeLock — Frontend Application
   Editorial SOW Risk Auditing, Change-Order Billing, Client Portals & Gmail Drafts
   ========================================================================== */

(function () {
  'use strict';

  // --------------------------------------------------------------------------
  // Sample SOW Presets for Public & Standalone Scope Auditor
  // --------------------------------------------------------------------------
  const SOW_PRESETS = [
    {
      id: 'brand-web',
      label: 'Risky Brand & Web SOW',
      revisionCap: 0,
      text: `Statement of Work — Brand Identity & Marketing Site

Agency will deliver a full redesign of Client's brand identity and marketing website including homepage, product pages, blog, etc., plus various marketing collateral and minor tweaks as needed.

Revisions: We offer unlimited revisions until client is satisfied so the final product feels right. Launch timeline is ASAP, and Agency will provide ongoing support and small adjustments after launch at no additional cost.

Commercials: All-inclusive fee of $24,000. Final deliverables and third-party integrations are TBD during kickoff.`,
    },
    {
      id: 'product-retainer',
      label: 'Loose Product Design Retainer',
      revisionCap: 0,
      text: `Product Design Engagement — Mobile & Web App

Studio will provide end-to-end UX/UI design for Client's upcoming platform, covering onboarding, dashboards, settings, and more. We will handle reasonable revisions and quick fixes on a best effort basis whenever needed.

All design files will be handed over once the project is done to client's complete satisfaction. Ongoing post-launch support and assorted icon updates are included in the fixed price for all work ($18,500).`,
    },
    {
      id: 'saas-mvp',
      label: 'Vague SaaS MVP Build',
      revisionCap: 0,
      text: `Turnkey SaaS MVP Development SOW

Contractor will build a turnkey solution for Client's B2B analytics portal including auth, billing, reporting, and similar modules. Additional API integrations are to be determined as the build progresses.

Contractor commits to whatever is needed to ship immediately, with unlimited updates during beta and maintenance included after launch. Total fee: $42,000 all-inclusive.`,
    },
  ];

  // --------------------------------------------------------------------------
  // Global Application State
  // --------------------------------------------------------------------------
  const state = {
    mode: 'boot', // 'boot' | 'landing' | 'workspace' | 'portal'
    user: null,
    wsView: 'overview', // 'overview' | 'projects' | 'project-detail' | 'auditor' | 'change-orders' | 'settings'
    dashboard: null,
    projects: [],
    allChangeOrders: [],
    allChangeOrdersLoaded: false,
    currentProject: null,
    currentProjectAnalysis: null,
    currentProjectTab: 'sow', // 'sow' | 'change-orders' | 'deliverables' | 'audit'
    projectFilter: { query: '', status: 'all' },
    coFilter: 'all',
    mobileSidebarOpen: false,

    // Landing live auditor state
    landingPresetId: SOW_PRESETS[0].id,
    landingSowText: SOW_PRESETS[0].text,
    landingRevisionCap: 0,
    landingFlags: {
      hasExclusions: false,
      hasPaymentSchedule: false,
      hasChangeRate: false,
    },
    landingAnalysis: null,
    landingAnalyzing: false,
    landingHardenedApplied: false,

    // Standalone workspace auditor state
    wsAuditorText: SOW_PRESETS[0].text,
    wsAuditorOriginal: SOW_PRESETS[0].text,
    wsAuditorRevisionCap: 0,
    wsAuditorAnalysis: null,
    wsAuditorAnalyzing: false,
    wsAuditorDiffMode: false,

    // Project SOW live draft buffer
    projectSowDraft: '',
    projectRevCapDraft: 2,
    projectLiveAnalysis: null,

    // Portal state
    portalToken: null,
    portalData: null,
    portalError: null,
    portalLoading: false,

    // Settings state
    showApiKey: false,
  };

  const appRoot = document.getElementById('app-root');
  const modalRoot = document.getElementById('modal-root');
  const toastRegion = document.getElementById('toast-region');

  // --------------------------------------------------------------------------
  // Formatting, Escaping & Defensive Helpers
  // --------------------------------------------------------------------------
  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatCurrency(amount, currency = 'USD', { signed = false } = {}) {
    const num = Number(amount || 0);
    const abs = Math.abs(num);
    let formatted;
    try {
      formatted = new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: currency || 'USD',
        maximumFractionDigits: abs % 1 === 0 ? 0 : 2,
      }).format(abs);
    } catch {
      formatted = `$${abs.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
    }
    if (num < 0) return `-${formatted}`;
    if (signed && num > 0) return `+${formatted}`;
    return formatted;
  }

  function formatNumber(val) {
    const num = Number(val || 0);
    return Number.isInteger(num) ? num.toLocaleString('en-US') : num.toFixed(1);
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }

  function getScoreTone(score) {
    const s = Number(score || 0);
    if (s >= 80) return 'emerald';
    if (s >= 55) return 'amber';
    return 'crimson';
  }

  function getScoreColorHex(score) {
    const tone = getScoreTone(score);
    if (tone === 'emerald') return '#0F5132';
    if (tone === 'amber') return '#B45309';
    return '#B91C1C';
  }

  function getRiskLabel(riskLevel, score) {
    if (riskLevel) {
      const r = String(riskLevel).toLowerCase();
      if (r === 'low') return 'Low Risk';
      if (r === 'moderate' || r === 'medium') return 'Moderate Risk';
      if (r === 'high' || r === 'critical') return 'High Risk';
      return riskLevel;
    }
    const s = Number(score || 0);
    return s >= 80 ? 'Low Risk' : s >= 55 ? 'Moderate Risk' : 'High Risk';
  }

  function getStatusBadge(status) {
    const s = String(status || 'pending').toLowerCase();
    const map = {
      approved: { cls: 'badge-emerald', label: 'Approved' },
      active: { cls: 'badge-emerald', label: 'Active' },
      completed: { cls: 'badge-emerald', label: 'Completed' },
      paid: { cls: 'badge-emerald', label: 'Paid' },
      signed: { cls: 'badge-emerald', label: 'Signed' },
      invoiced: { cls: 'badge-amber', label: 'Invoiced' },
      pending: { cls: 'badge-amber', label: 'Pending Approval' },
      upcoming: { cls: 'badge-stone', label: 'Upcoming' },
      in_progress: { cls: 'badge-amber', label: 'In Progress' },
      changes_requested: { cls: 'badge-amber', label: 'Changes Requested' },
      at_risk: { cls: 'badge-crimson', label: 'At Risk' },
      declined: { cls: 'badge-crimson', label: 'Declined' },
      rejected: { cls: 'badge-crimson', label: 'Declined' },
      draft: { cls: 'badge-stone', label: 'Draft' },
    };
    const item = map[s] || { cls: 'badge-stone', label: s.replace(/_/g, ' ') };
    return `<span class="badge ${item.cls}">${escapeHtml(item.label)}</span>`;
  }

  // Dual-compatible field accessors for backend responses
  function getCoFee(co) {
    return Number(co?.impactFee ?? co?.costDelta ?? 0);
  }

  function getCoHours(co) {
    return Number(co?.impactHours ?? co?.hoursDelta ?? 0);
  }

  function getCoDays(co) {
    return Number(co?.impactDays ?? co?.daysDelta ?? 0);
  }

  function getCoSignerName(co) {
    return co?.signerName || co?.signedBy || '';
  }

  function getCoDecidedAt(co) {
    return co?.decidedAt || co?.signedAt || '';
  }

  function getCoComment(co) {
    return co?.decisionComment || co?.signerComment || '';
  }

  function getLoggedHours(p) {
    return Number(p?.loggedHours ?? p?.hoursLogged ?? 0);
  }

  function getPortalPath(co, project) {
    if (co && co.portalUrl) {
      return co.portalUrl.startsWith('http')
        ? co.portalUrl
        : co.portalUrl.startsWith('/')
          ? co.portalUrl
          : `/${co.portalUrl}`;
    }
    const token = co?.portalToken || co?.token || co?.approvalToken;
    if (token) return `/portal/${encodeURIComponent(token)}`;
    if (project?.portalUrl) return project.portalUrl;
    return null;
  }

  function getFullPortalUrl(co, project) {
    const path = getPortalPath(co, project);
    if (!path) return '';
    if (path.startsWith('http')) return path;
    return `${window.location.origin}${path}`;
  }

  function normalizeDeliverables(list) {
    if (!Array.isArray(list)) return [];
    return list.map((item, idx) => {
      if (typeof item === 'string') {
        return { title: item, criteria: '', status: 'pending', dueDate: '' };
      }
      return {
        title: item.title || item.name || `Deliverable ${idx + 1}`,
        criteria: item.acceptanceCriteria || item.criteria || item.description || '',
        status: item.status || 'pending',
        dueDate: item.dueDate || item.due_date || '',
      };
    });
  }

  function normalizeExclusions(list) {
    if (!Array.isArray(list)) return [];
    return list
      .map((item) =>
        typeof item === 'string'
          ? item
          : item?.item || item?.title || item?.text || item?.description || ''
      )
      .filter(Boolean);
  }

  function normalizeMilestones(list) {
    if (!Array.isArray(list)) return [];
    return list.map((item, idx) => {
      if (typeof item === 'string') {
        return { title: item, amount: null, percentage: null, due: '', status: 'upcoming' };
      }
      return {
        title: item.title || item.name || `Milestone ${idx + 1}`,
        amount: item.amount ?? null,
        percentage: item.percentage ?? null,
        due: item.dueDate || item.due_date || item.due || item.trigger || '',
        status: item.status || 'upcoming',
      };
    });
  }

  function getProjectApprovedCoTotal(project) {
    if (typeof project?.approvedCoTotal === 'number') return project.approvedCoTotal;
    if (typeof project?.approvedChangeOrderValue === 'number') return project.approvedChangeOrderValue;
    if (Array.isArray(project?.changeOrders)) {
      return project.changeOrders
        .filter((co) => co.status === 'approved')
        .reduce((sum, co) => sum + getCoFee(co), 0);
    }
    return 0;
  }

  function getProjectPendingCoCount(project) {
    if (typeof project?.pendingChangeOrdersCount === 'number') return project.pendingChangeOrdersCount;
    if (typeof project?.pendingChangeOrders === 'number') return project.pendingChangeOrders;
    if (typeof project?.pendingCoCount === 'number') return project.pendingCoCount;
    if (Array.isArray(project?.changeOrders)) {
      return project.changeOrders.filter((co) => co.status === 'pending').length;
    }
    return 0;
  }

  function getProjectRevisedTotal(project) {
    if (typeof project?.totalContractValue === 'number') return project.totalContractValue;
    if (typeof project?.revisedTotal === 'number') return project.revisedTotal;
    return Number(project?.baseFee || 0) + getProjectApprovedCoTotal(project);
  }

  function getProjectScore(project, analysis = null) {
    if (analysis && typeof analysis.score === 'number') return analysis.score;
    if (project?.analysis && typeof project.analysis.score === 'number') return project.analysis.score;
    if (typeof project?.clarityScore === 'number') return project.clarityScore;
    if (typeof project?.scopeScore === 'number') return project.scopeScore;
    return 0;
  }

  function formatAuditActionLabel(action) {
    const map = {
      'project.created': 'Engagement Created',
      'project.updated': 'SOW & Engagement Updated',
      'project.hours_logged': 'Hours Logged',
      'change_order.created': 'Change Order Created',
      'change_order.updated': 'Change Order Updated',
      'change_order.client_approved': 'Client Signed Change Order',
      'change_order.client_declined': 'Client Declined Change Order',
      'gmail.draft_created': 'Gmail Draft Saved',
      'auth.demo_login': 'Demo Session Started',
    };
    return map[action] || String(action || 'Audit Event').replace(/[._]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function formatAuditDetailText(ev, currency = 'USD') {
    if (ev.summary || ev.message || ev.detail) {
      return ev.summary || ev.message || ev.detail;
    }
    const d = ev.details;
    if (!d || typeof d !== 'object') return '';
    const parts = [];
    if (d.code) parts.push(d.code);
    if (d.title) parts.push(d.title);
    if (d.impactFee !== undefined) parts.push(formatCurrency(d.impactFee, currency, { signed: true }));
    if (d.hours !== undefined) parts.push(`+${formatNumber(d.hours)}h logged`);
    if (d.note) parts.push(d.note);
    if (d.clarityScore !== undefined && d.previousClarityScore !== undefined && d.clarityScore !== d.previousClarityScore) {
      parts.push(`Clarity Score ${d.previousClarityScore} → ${d.clarityScore}/100`);
    } else if (d.clarityScore !== undefined) {
      parts.push(`Clarity Score ${d.clarityScore}/100`);
    }
    if (d.recipient) parts.push(`Draft to ${d.recipient}`);
    if (d.subject) parts.push(`“${d.subject}”`);
    if (d.status && !parts.length) parts.push(`Status: ${d.status}`);
    return parts.join(' · ');
  }

  function showToast(message, variant = 'default') {
    const el = document.createElement('div');
    el.className = `toast ${variant === 'emerald' ? 'is-emerald' : variant === 'error' ? 'is-error' : ''}`;
    el.innerHTML = `<span>${escapeHtml(message)}</span>`;
    toastRegion.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      el.style.transition = 'opacity 180ms ease, transform 180ms ease';
      setTimeout(() => el.remove(), 200);
    }, 3400);
  }

  async function copyToClipboard(text, successMessage = 'Copied to clipboard') {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast(successMessage, 'emerald');
    } catch {
      showToast('Unable to copy automatically — please copy manually.', 'error');
    }
  }

  // --------------------------------------------------------------------------
  // API Client
  // --------------------------------------------------------------------------
  async function api(path, options = {}) {
    const fetchOpts = {
      method: options.method || 'GET',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
      },
    };
    if (options.body !== undefined) {
      fetchOpts.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
    }

    const res = await fetch(path, fetchOpts);
    const contentType = res.headers.get('content-type') || '';
    let data = null;
    if (contentType.includes('application/json')) {
      data = await res.json().catch(() => null);
    } else {
      const txt = await res.text().catch(() => '');
      data = { text: txt };
    }

    if (!res.ok) {
      const msg = (data && (data.error || data.message)) || `Request failed (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  // --------------------------------------------------------------------------
  // Reusable UI Components
  // --------------------------------------------------------------------------
  function renderBrandMark() {
    return `
      <span class="wordmark">
        <svg width="24" height="24" viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="6" fill="#0F5132"></rect>
          <path d="M10 15V12a6 6 0 1 1 12 0v3" fill="none" stroke="#FAF9F6" stroke-width="2.2" stroke-linecap="round"></path>
          <rect x="8" y="15" width="16" height="11" rx="2.5" fill="none" stroke="#FAF9F6" stroke-width="2.2"></rect>
          <circle cx="16" cy="20.5" r="1.6" fill="#FAF9F6"></circle>
        </svg>
        <span class="wordmark-text">ScopeLock</span>
      </span>
    `;
  }

  function renderAnalysisReport(analysis, { loading = false, emptyHint = 'Click "Analyze Scope" to audit this Statement of Work.' } = {}) {
    if (loading) {
      return `
        <div class="stone-well" style="padding: 36px 20px; text-align: center;">
          <p class="font-mono" style="font-size: 13px; color: var(--brand);">Running 19-rule Scope Clarity Audit…</p>
          <p class="text-muted" style="font-size: 13px; margin-top: 6px;">Checking ambiguity, revision boundaries, commercial protections, and acceptance gates.</p>
        </div>
      `;
    }

    if (!analysis) {
      return `
        <div class="stone-well" style="padding: 36px 20px; text-align: center;">
          <p style="font-size: 14px; color: var(--ink-secondary);">${escapeHtml(emptyHint)}</p>
        </div>
      `;
    }

    const score = Math.max(0, Math.min(100, Number(analysis.score || 0)));
    const tone = getScoreTone(score);
    const strokeHex = getScoreColorHex(score);
    const radius = 36;
    const circumference = 2 * Math.PI * radius;
    const offset = circumference - (score / 100) * circumference;

    const cats = analysis.categories || {};
    const catKeys = ['ambiguity', 'boundaries', 'commercial', 'acceptance'];
    const maxVal = Math.max(...catKeys.map((k) => Number(cats[k] ?? 0)), 25) > 25 ? 100 : 25;

    const categoryCards = catKeys
      .map((key) => {
        const raw = Number(cats[key] ?? 0);
        const pct = Math.max(0, Math.min(100, Math.round((raw / maxVal) * 100)));
        const catTone = getScoreTone(pct);
        return `
          <div class="category-item">
            <div class="category-top">
              <span class="category-name">${escapeHtml(key)}</span>
              <span class="category-val">${raw}/${maxVal}</span>
            </div>
            <div class="meter-track">
              <div class="meter-fill fill-${catTone}" style="width: ${pct}%;"></div>
            </div>
          </div>
        `;
      })
      .join('');

    const findings = Array.isArray(analysis.findings) ? analysis.findings : [];
    const findingsHtml =
      findings.length === 0
        ? `<div class="empty-findings">
            <strong>Zero scope-creep traps detected.</strong>
            <div style="margin-top: 4px; font-size: 13px;">All four protective categories pass contract-grade boundaries.</div>
          </div>`
        : `<div class="findings-list">
            ${findings
              .map((f) => {
                const sev = String(f.severity || 'medium').toLowerCase();
                const sevBadge =
                  sev === 'high' ? 'badge-crimson' : sev === 'medium' ? 'badge-amber' : 'badge-stone';
                return `
                  <article class="finding-card">
                    <div class="finding-head">
                      <span class="finding-title">${escapeHtml(f.title || 'Scope Risk')}</span>
                      <div style="display:flex; gap:6px; align-items:center; flex-shrink:0;">
                        <span class="badge badge-stone">${escapeHtml(f.category || 'scope')}</span>
                        <span class="badge ${sevBadge}">${escapeHtml(sev)}</span>
                      </div>
                    </div>
                    ${
                      f.phrase
                        ? `<code class="finding-phrase sev-${escapeHtml(sev)}">“${escapeHtml(f.phrase)}”</code>`
                        : `<span class="font-mono" style="font-size:11px; color: var(--amber);">Missing structural clause</span>`
                    }
                    <p class="finding-desc">${escapeHtml(f.explanation || '')}</p>
                    ${
                      f.suggestedRewrite
                        ? `<div class="finding-rewrite">
                            <strong>Hardened Rewrite</strong>
                            ${escapeHtml(f.suggestedRewrite)}
                          </div>`
                        : ''
                    }
                  </article>
                `;
              })
              .join('')}
          </div>`;

    return `
      <div class="score-header-card">
        <div class="score-dial" aria-label="Scope Clarity Score ${score} out of 100">
          <svg viewBox="0 0 86 86">
            <circle class="score-dial-track" cx="43" cy="43" r="${radius}"></circle>
            <circle
              class="score-dial-fill"
              cx="43"
              cy="43"
              r="${radius}"
              stroke="${strokeHex}"
              stroke-dasharray="${circumference.toFixed(2)}"
              stroke-dashoffset="${offset.toFixed(2)}"
            ></circle>
          </svg>
          <div class="score-dial-center">
            <span class="score-dial-num" style="color: ${strokeHex};">${score}</span>
            <span class="score-dial-max">/ 100</span>
          </div>
        </div>
        <div class="score-meta">
          <div class="score-meta-top">
            <span class="badge badge-${tone}">${escapeHtml(getRiskLabel(analysis.riskLevel, score))}</span>
            ${analysis.grade ? `<span class="score-grade-tag">Grade ${escapeHtml(analysis.grade)}</span>` : ''}
            <span class="font-mono text-tertiary" style="font-size: 11.5px;">${findings.length} ${findings.length === 1 ? 'finding' : 'findings'}</span>
          </div>
          <p class="score-summary-text">${escapeHtml(analysis.summary || 'Scope analysis complete.')}</p>
        </div>
      </div>

      <div class="category-grid">${categoryCards}</div>

      <div>
        <div class="pane-topbar" style="margin-bottom: 10px;">
          <span class="pane-title">Itemized Audit Findings</span>
          <span class="font-mono text-tertiary" style="font-size: 11.5px;">Sorted by severity</span>
        </div>
        ${findingsHtml}
      </div>
    `;
  }

  // --------------------------------------------------------------------------
  // VIEW 1: MARKETING LANDING & INSTANT LIVE SOW AUDITOR
  // --------------------------------------------------------------------------
  function renderLanding() {
    document.title = 'ScopeLock — SOW Risk Auditing & Change-Order Billing for Studios';

    const presetButtons = SOW_PRESETS.map(
      (p) => `
        <button
          type="button"
          class="preset-btn ${state.landingPresetId === p.id ? 'is-active' : ''}"
          id="landing-preset-${escapeHtml(p.id)}"
          data-preset-id="${escapeHtml(p.id)}"
        >${escapeHtml(p.label)}</button>
      `
    ).join('');

    const canHarden = Boolean(state.landingAnalysis && state.landingAnalysis.hardenedText);

    appRoot.innerHTML = `
      <div class="landing-shell" id="view-landing">
        <header class="landing-nav">
          <div class="container landing-nav-inner">
            <a href="/" id="landing-logo-link">${renderBrandMark()}</a>
            <nav class="landing-nav-links" aria-label="Primary navigation">
              <a href="#auditor" id="nav-link-auditor">Live Auditor</a>
              <a href="#how-it-works" id="nav-link-how">How It Works</a>
              <a href="#pricing" id="nav-link-pricing">Pricing</a>
            </nav>
            <div class="landing-nav-actions">
              <button type="button" class="btn btn-ghost btn-sm" id="nav-signin-btn">Sign In</button>
              <button type="button" class="btn btn-primary btn-sm" id="nav-demo-btn">Explore Live Demo</button>
            </div>
          </div>
        </header>

        <main>
          <section class="hero-section">
            <div class="container hero-grid">
              <div class="hero-copy">
                <span class="eyebrow">Contract Clarity &amp; Change-Order Ledger</span>
                <h1 class="hero-title">Stop absorbing <em>unbilled</em> scope creep.</h1>
                <p class="hero-subtitle">
                  ScopeLock audits Statements of Work before kickoff, rewrites ambiguous clauses into enforceable boundaries, and turns out-of-scope requests into client-signed change orders with cryptographic receipts and draft-only Gmail dispatch.
                </p>
                <div class="hero-cta-row">
                  <button type="button" class="btn btn-primary btn-lg" id="hero-demo-btn">Launch Live Demo Workspace</button>
                  <a href="#auditor" class="btn btn-secondary btn-lg" id="hero-audit-btn">Audit an SOW Free</a>
                </div>
                <div class="hero-proof-strip">
                  <span>19-rule deterministic SOW audit</span>
                  <span class="hero-proof-sep">/</span>
                  <span>SHA-256 approval portals</span>
                  <span class="hero-proof-sep">/</span>
                  <span>Draft-only Gmail workflow</span>
                </div>
              </div>

              <div class="hero-visual-frame">
                <div class="hero-img-wrap" id="hero-img-wrap">
                  <img
                    id="hero-editorial-img"
                    src="/assets/scopelock_hero_editorial.png"
                    alt="ScopeLock architectural Statement of Work audit blueprint and change-order ledger"
                  />
                  <div class="hero-fallback" aria-hidden="true">
                    <div class="fallback-doc-head">
                      <div>
                        <div class="eyebrow" style="margin-bottom:6px;">SOW AUDIT PLATE</div>
                        <div class="fallback-doc-title">Northstar Product Studio</div>
                      </div>
                      <span class="badge badge-emerald font-mono">Score 96/100</span>
                    </div>
                    <div class="fallback-lines">
                      <div class="fallback-clause">
                        <span>Revision Cap: 2 consolidated rounds per milestone</span>
                        <span class="badge badge-emerald">Hardened</span>
                      </div>
                      <div class="fallback-clause">
                        <span>Change Order CO-001 · SOC 2 Audit Log Viewer</span>
                        <span class="font-mono" style="color: var(--brand); font-weight:600;">+$6,800</span>
                      </div>
                      <div class="fallback-clause">
                        <span>Client Portal Approval · SHA-256 Verified</span>
                        <span class="badge badge-emerald">Signed</span>
                      </div>
                    </div>
                    <div class="fallback-footer">
                      <span>PROTECTED MARGIN: 98.4%</span>
                      <span>GMAIL DRAFT READY</span>
                    </div>
                  </div>
                </div>
                <div class="hero-visual-caption">
                  <span>FIG. 01 — ARCHITECTURAL SOW AUDIT &amp; CHANGE-ORDER LEDGER</span>
                  <span>NORTHSTAR STUDIO</span>
                </div>
              </div>
            </div>
          </section>

          <section class="landing-section" id="auditor">
            <div class="container">
              <div class="section-header-row">
                <div class="section-header" style="margin-bottom: 0;">
                  <span class="eyebrow">Live Public SOW Risk Auditor</span>
                  <h2 class="section-title">Test your Statement of Work right now.</h2>
                  <p class="section-lead">
                    Paste any freelance or agency SOW below. ScopeLock flags open-ended wording, missing revision caps, and commercial blind spots—then auto-hardens the text to contract grade.
                  </p>
                </div>
                <div class="preset-bar" aria-label="Sample SOW presets">
                  <span class="preset-label">Samples:</span>
                  ${presetButtons}
                </div>
              </div>

              <div class="auditor-workbench">
                <div class="auditor-pane auditor-pane-left">
                  <div class="pane-topbar">
                    <span class="pane-title">Statement of Work Draft</span>
                    <span class="font-mono text-tertiary" style="font-size: 11.5px;">
                      ${state.landingSowText.trim().split(/\s+/).filter(Boolean).length} words
                    </span>
                  </div>

                  <textarea
                    id="landing-sow-input"
                    class="textarea textarea-mono"
                    rows="14"
                    aria-label="Statement of Work text to analyze"
                    placeholder="Paste your Statement of Work or proposal scope here..."
                  >${escapeHtml(state.landingSowText)}</textarea>

                  <div class="auditor-controls-row">
                    <label class="inline-num-field" for="landing-revision-cap">
                      <span>Revision Cap</span>
                      <input
                        type="number"
                        min="0"
                        max="20"
                        id="landing-revision-cap"
                        value="${escapeHtml(state.landingRevisionCap)}"
                      />
                    </label>
                    <label class="checkbox-row">
                      <input type="checkbox" id="landing-flag-exclusions" ${state.landingFlags.hasExclusions ? 'checked' : ''} />
                      <span>Exclusions listed</span>
                    </label>
                    <label class="checkbox-row">
                      <input type="checkbox" id="landing-flag-payment" ${state.landingFlags.hasPaymentSchedule ? 'checked' : ''} />
                      <span>Payment schedule</span>
                    </label>
                    <label class="checkbox-row">
                      <input type="checkbox" id="landing-flag-rate" ${state.landingFlags.hasChangeRate ? 'checked' : ''} />
                      <span>Change rate</span>
                    </label>
                  </div>

                  <div class="auditor-action-bar">
                    <button
                      type="button"
                      class="btn btn-primary"
                      id="landing-analyze-btn"
                      ${state.landingAnalyzing ? 'disabled' : ''}
                    >${state.landingAnalyzing ? 'Analyzing…' : 'Analyze Scope'}</button>

                    <button
                      type="button"
                      class="btn btn-secondary"
                      id="landing-harden-btn"
                      ${!canHarden || state.landingAnalyzing ? 'disabled' : ''}
                    >Apply Auto-Hardened Clauses</button>

                    ${
                      state.landingHardenedApplied
                        ? `<button type="button" class="btn btn-subtle btn-sm" id="landing-copy-hardened-btn">Copy Hardened SOW</button>`
                        : ''
                    }
                  </div>
                </div>

                <div class="auditor-pane auditor-pane-right" id="landing-audit-results">
                  ${renderAnalysisReport(state.landingAnalysis, { loading: state.landingAnalyzing })}
                </div>
              </div>
            </div>
          </section>

          <section class="landing-section" id="how-it-works">
            <div class="container">
              <div class="section-header">
                <span class="eyebrow">How ScopeLock Works</span>
                <h2 class="section-title">Three disciplined checkpoints between signed fee and final invoice.</h2>
              </div>
              <div class="steps-grid">
                <article class="step-col">
                  <span class="step-num">01 / AUDIT &amp; HARDEN</span>
                  <h3 class="step-heading">Eliminate scope loopholes before kickoff</h3>
                  <p class="step-body">
                    Every engagement receives a 0–100 Scope Clarity Score across Ambiguity, Boundaries, Commercials, and Acceptance. Auto-harden clauses in one click and store the finalized SOW alongside explicit exclusions.
                  </p>
                </article>
                <article class="step-col">
                  <span class="step-num">02 / PRICE EVERY SHIFT</span>
                  <h3 class="step-heading">Convert mid-sprint asks into clean Change Orders</h3>
                  <p class="step-body">
                    When a stakeholder asks for extra templates, net-new integrations, or another round of polish, log the cost, hours, and timeline delta in seconds and monitor live effective hourly rate.
                  </p>
                </article>
                <article class="step-col">
                  <span class="step-num">03 / SIGN &amp; DRAFT IN GMAIL</span>
                  <h3 class="step-heading">Share a verified portal &amp; stage client emails safely</h3>
                  <p class="step-body">
                    Clients review the original fee, delta, and revised total on a clean letterhead portal and sign with a SHA-256 verification hash. ScopeLock stages polished emails strictly as Gmail drafts—never auto-sending.
                  </p>
                </article>
              </div>
            </div>
          </section>

          <section class="landing-section" id="pricing">
            <div class="container">
              <div class="section-header">
                <span class="eyebrow">Transparent Pricing</span>
                <h2 class="section-title">Pays for itself on the first captured change order.</h2>
                <p class="section-lead">Simple studio pricing with no revenue-share tax on approved change orders.</p>
              </div>
              <div class="pricing-grid">
                <article class="pricing-card">
                  <div>
                    <div class="pricing-tier">
                      <span>Solo</span>
                      <span class="badge badge-stone">Independent</span>
                    </div>
                    <div class="pricing-price">
                      <span class="pricing-amount">$0</span>
                      <span class="pricing-cadence">/ month</span>
                    </div>
                    <p class="pricing-desc">For independent designers, engineers, and consultants protecting fixed-fee sprints.</p>
                    <ul class="pricing-features">
                      <li><span class="pricing-check">✓</span><span>Up to 3 active engagements</span></li>
                      <li><span class="pricing-check">✓</span><span>Unlimited live SOW Risk Audits &amp; auto-hardening</span></li>
                      <li><span class="pricing-check">✓</span><span>Printable contracts &amp; CSV/JSON exports</span></li>
                      <li><span class="pricing-check">✓</span><span>Hours burn &amp; effective hourly rate tracking</span></li>
                    </ul>
                  </div>
                  <button type="button" class="btn btn-secondary btn-block" id="pricing-solo-btn">Start Free Account</button>
                </article>

                <article class="pricing-card is-featured">
                  <div>
                    <div class="pricing-tier">
                      <span>Studio Pro</span>
                      <span class="badge badge-emerald">Recommended</span>
                    </div>
                    <div class="pricing-price">
                      <span class="pricing-amount">$49</span>
                      <span class="pricing-cadence">/ month</span>
                    </div>
                    <p class="pricing-desc">For boutique studios running multiple client retainers and product engagements.</p>
                    <ul class="pricing-features">
                      <li><span class="pricing-check">✓</span><span>Unlimited engagements &amp; change orders</span></li>
                      <li><span class="pricing-check">✓</span><span>Branded Client Approval Portals with SHA-256 receipts</span></li>
                      <li><span class="pricing-check">✓</span><span>Draft-only Gmail Composer integration</span></li>
                      <li><span class="pricing-check">✓</span><span>Full tamper-evident engagement audit ledger</span></li>
                    </ul>
                  </div>
                  <button type="button" class="btn btn-primary btn-block" id="pricing-pro-btn">Explore Studio Demo</button>
                </article>

                <article class="pricing-card">
                  <div>
                    <div class="pricing-tier">
                      <span>Agency Scale</span>
                      <span class="badge badge-stone">Multi-Team</span>
                    </div>
                    <div class="pricing-price">
                      <span class="pricing-amount">$149</span>
                      <span class="pricing-cadence">/ month</span>
                    </div>
                    <p class="pricing-desc">For multi-producer agencies integrating scope audits into CRM &amp; billing pipelines.</p>
                    <ul class="pricing-features">
                      <li><span class="pricing-check">✓</span><span>Everything in Studio Pro</span></li>
                      <li><span class="pricing-check">✓</span><span>Programmatic REST API &amp; CLI automation keys</span></li>
                      <li><span class="pricing-check">✓</span><span>Custom clause library &amp; multi-currency billing</span></li>
                      <li><span class="pricing-check">✓</span><span>Dedicated onboarding &amp; SOW migration</span></li>
                    </ul>
                  </div>
                  <button type="button" class="btn btn-secondary btn-block" id="pricing-scale-btn">Create Agency Workspace</button>
                </article>
              </div>
            </div>
          </section>
        </main>

        <footer class="landing-footer">
          <div class="container landing-footer-inner">
            ${renderBrandMark()}
            <span>Built for freelancers and boutique studios protecting craft and margin.</span>
            <button type="button" class="btn btn-subtle btn-sm" id="footer-demo-btn">Launch Northstar Studio Demo</button>
          </div>
        </footer>
      </div>
    `;

    bindLandingEvents();
  }

  function bindLandingEvents() {
    const heroImg = document.getElementById('hero-editorial-img');
    const heroWrap = document.getElementById('hero-img-wrap');
    if (heroImg && heroWrap) {
      heroImg.addEventListener('error', () => heroWrap.classList.add('is-fallback'));
      if (heroImg.complete && heroImg.naturalWidth === 0) {
        heroWrap.classList.add('is-fallback');
      }
    }

    document.getElementById('nav-signin-btn')?.addEventListener('click', () => openAuthModal('login'));
    document.getElementById('nav-demo-btn')?.addEventListener('click', handleDemoLogin);
    document.getElementById('hero-demo-btn')?.addEventListener('click', handleDemoLogin);
    document.getElementById('pricing-pro-btn')?.addEventListener('click', handleDemoLogin);
    document.getElementById('footer-demo-btn')?.addEventListener('click', handleDemoLogin);
    document.getElementById('pricing-solo-btn')?.addEventListener('click', () => openAuthModal('register'));
    document.getElementById('pricing-scale-btn')?.addEventListener('click', () => openAuthModal('register'));

    document.getElementById('hero-audit-btn')?.addEventListener('click', () => {
      setTimeout(() => document.getElementById('landing-sow-input')?.focus(), 250);
    });

    document.querySelectorAll('[data-preset-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = SOW_PRESETS.find((p) => p.id === btn.dataset.presetId);
        if (!preset) return;
        state.landingPresetId = preset.id;
        state.landingSowText = preset.text;
        state.landingRevisionCap = preset.revisionCap;
        state.landingFlags = { hasExclusions: false, hasPaymentSchedule: false, hasChangeRate: false };
        state.landingHardenedApplied = false;
        renderLanding();
        runLandingAnalysis();
      });
    });

    document.getElementById('landing-sow-input')?.addEventListener('input', (e) => {
      state.landingSowText = e.target.value;
    });
    document.getElementById('landing-revision-cap')?.addEventListener('input', (e) => {
      state.landingRevisionCap = Number(e.target.value || 0);
    });
    document.getElementById('landing-flag-exclusions')?.addEventListener('change', (e) => {
      state.landingFlags.hasExclusions = e.target.checked;
    });
    document.getElementById('landing-flag-payment')?.addEventListener('change', (e) => {
      state.landingFlags.hasPaymentSchedule = e.target.checked;
    });
    document.getElementById('landing-flag-rate')?.addEventListener('change', (e) => {
      state.landingFlags.hasChangeRate = e.target.checked;
    });

    document.getElementById('landing-analyze-btn')?.addEventListener('click', runLandingAnalysis);
    document.getElementById('landing-harden-btn')?.addEventListener('click', applyLandingHardening);
    document.getElementById('landing-copy-hardened-btn')?.addEventListener('click', () => {
      copyToClipboard(state.landingSowText, 'Hardened SOW copied to clipboard');
    });
  }

  async function runLandingAnalysis() {
    const text = (state.landingSowText || '').trim();
    if (!text) {
      showToast('Paste a Statement of Work to analyze.', 'error');
      return;
    }
    state.landingAnalyzing = true;
    updateLandingAuditPane();

    try {
      const result = await api('/api/analyze', {
        method: 'POST',
        body: {
          text,
          revisionCap: state.landingRevisionCap > 0 ? state.landingRevisionCap : undefined,
          hasExclusions: state.landingFlags.hasExclusions,
          hasPaymentSchedule: state.landingFlags.hasPaymentSchedule,
          hasChangeRate: state.landingFlags.hasChangeRate,
        },
      });
      state.landingAnalysis = result;
    } catch (err) {
      showToast(err.message || 'Analysis failed', 'error');
    } finally {
      state.landingAnalyzing = false;
      renderLanding();
    }
  }

  function updateLandingAuditPane() {
    const pane = document.getElementById('landing-audit-results');
    if (pane) {
      pane.innerHTML = renderAnalysisReport(state.landingAnalysis, { loading: state.landingAnalyzing });
    }
    const btn = document.getElementById('landing-analyze-btn');
    if (btn) {
      btn.disabled = state.landingAnalyzing;
      btn.textContent = state.landingAnalyzing ? 'Analyzing…' : 'Analyze Scope';
    }
  }

  async function applyLandingHardening() {
    if (!state.landingAnalysis?.hardenedText) return;
    state.landingSowText = state.landingAnalysis.hardenedText;
    if (!state.landingRevisionCap || state.landingRevisionCap < 1) {
      state.landingRevisionCap = 2;
    }
    state.landingFlags = {
      hasExclusions: true,
      hasPaymentSchedule: true,
      hasChangeRate: true,
    };
    state.landingHardenedApplied = true;
    renderLanding();
    await runLandingAnalysis();
    showToast('Auto-hardened clauses applied — Scope Clarity Score upgraded!', 'emerald');
  }

  async function handleDemoLogin() {
    try {
      const res = await api('/api/auth/demo', { method: 'POST', body: {} });
      state.user = res.user;
      closeModal();
      await enterWorkspace('overview');
      showToast(`Signed into ${state.user.agencyName || 'Northstar Product Studio'}`, 'emerald');
    } catch (err) {
      showToast(err.message || 'Could not launch demo workspace', 'error');
    }
  }

  // --------------------------------------------------------------------------
  // VIEW 2: AUTHENTICATED STUDIO WORKSPACE
  // --------------------------------------------------------------------------
  async function enterWorkspace(initialView = 'overview') {
    state.mode = 'workspace';
    state.wsView = initialView;
    await refreshDashboard();
    renderWorkspace();
  }

  async function refreshDashboard() {
    const data = await api('/api/dashboard');
    state.dashboard = data;
    if (data.user) state.user = data.user;
    state.projects = Array.isArray(data.projects) ? data.projects : [];
    state.allChangeOrdersLoaded = false;
  }

  async function loadAllChangeOrders() {
    const projects = state.projects || [];
    if (projects.length === 0) {
      state.allChangeOrders = [];
      state.allChangeOrdersLoaded = true;
      return;
    }
    try {
      const details = await Promise.all(
        projects.map((p) => api(`/api/projects/${encodeURIComponent(p.id)}`).catch(() => null))
      );
      const items = [];
      for (const d of details) {
        if (!d || !d.project) continue;
        const proj = d.project;
        for (const co of proj.changeOrders || []) {
          items.push({ ...co, _project: proj });
        }
      }
      items.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
      state.allChangeOrders = items;
      state.allChangeOrdersLoaded = true;
    } catch {
      state.allChangeOrders = (state.dashboard?.pendingChangeOrders || []).map((co) => ({
        ...co,
        _project: state.projects.find((p) => String(p.id) === String(co.projectId)) || null,
      }));
      state.allChangeOrdersLoaded = true;
    }
  }

  async function openProjectDetail(projectId, tab = 'sow') {
    try {
      const res = await api(`/api/projects/${encodeURIComponent(projectId)}`);
      state.currentProject = res.project;
      state.currentProjectAnalysis = res.analysis || res.project?.analysis || null;
      state.currentProjectTab = tab;
      state.projectSowDraft = res.project.sowText || '';
      state.projectRevCapDraft = Number(res.project.revisionCap ?? 2);
      state.projectLiveAnalysis = state.currentProjectAnalysis;
      state.wsView = 'project-detail';
      state.mobileSidebarOpen = false;
      renderWorkspace();
    } catch (err) {
      showToast(err.message || 'Failed to load engagement', 'error');
    }
  }

  function renderWorkspace() {
    const user = state.user || {};
    const agencyName = user.agencyName || 'Northstar Product Studio';
    const currency = user.currency || 'USD';
    const projectsCount = state.projects.length;
    const metrics = state.dashboard?.metrics || state.dashboard?.stats || {};
    const pendingCos = Number(
      metrics.pendingChangeOrdersCount ??
        (state.dashboard?.pendingChangeOrders || []).length ??
        0
    );

    let mainContent = '';
    if (state.wsView === 'overview') {
      document.title = `Overview — ${agencyName} | ScopeLock`;
      mainContent = renderOverviewCanvas(currency);
    } else if (state.wsView === 'projects') {
      document.title = `Engagements — ${agencyName} | ScopeLock`;
      mainContent = renderProjectsListCanvas(currency);
    } else if (state.wsView === 'project-detail' && state.currentProject) {
      document.title = `${state.currentProject.title} — ScopeLock`;
      mainContent = renderProjectDetailCanvas(state.currentProject, currency);
    } else if (state.wsView === 'auditor') {
      document.title = `Scope Auditor — ${agencyName} | ScopeLock`;
      mainContent = renderWorkspaceAuditorCanvas();
    } else if (state.wsView === 'change-orders') {
      document.title = `Change Orders — ${agencyName} | ScopeLock`;
      mainContent = renderAllChangeOrdersCanvas(state.allChangeOrders, currency);
    } else if (state.wsView === 'settings') {
      document.title = `API & Settings — ${agencyName} | ScopeLock`;
      mainContent = renderSettingsCanvas(user);
    } else {
      mainContent = renderOverviewCanvas(currency);
    }

    appRoot.innerHTML = `
      <div class="mobile-topbar no-print">
        <button type="button" class="btn btn-subtle btn-sm" id="mobile-menu-btn" aria-label="Open navigation">Menu</button>
        ${renderBrandMark()}
        <button type="button" class="btn btn-primary btn-xs" id="mobile-new-project-btn">+ New</button>
      </div>

      <div class="workspace-shell" id="view-workspace">
        <aside class="workspace-sidebar no-print ${state.mobileSidebarOpen ? 'is-open' : ''}" id="workspace-sidebar" aria-label="Studio navigation">
          <div class="sidebar-top">
            <div class="sidebar-brand-row">
              <a href="/" id="ws-logo-link">${renderBrandMark()}</a>
              ${
                state.mobileSidebarOpen
                  ? `<button type="button" class="btn btn-ghost btn-xs" id="mobile-close-sidebar">✕</button>`
                  : ''
              }
            </div>

            <button type="button" class="btn btn-primary btn-block" id="sidebar-new-project-btn">+ New Engagement</button>

            <nav class="sidebar-nav">
              <button type="button" class="sidebar-link ${state.wsView === 'overview' ? 'is-active' : ''}" id="nav-ws-overview" data-ws-nav="overview">
                <span class="sidebar-link-left">Overview</span>
              </button>
              <button type="button" class="sidebar-link ${state.wsView === 'projects' || state.wsView === 'project-detail' ? 'is-active' : ''}" id="nav-ws-projects" data-ws-nav="projects">
                <span class="sidebar-link-left">Engagements</span>
                <span class="sidebar-count">${projectsCount}</span>
              </button>
              <button type="button" class="sidebar-link ${state.wsView === 'auditor' ? 'is-active' : ''}" id="nav-ws-auditor" data-ws-nav="auditor">
                <span class="sidebar-link-left">Scope Auditor</span>
              </button>
              <button type="button" class="sidebar-link ${state.wsView === 'change-orders' ? 'is-active' : ''}" id="nav-ws-change-orders" data-ws-nav="change-orders">
                <span class="sidebar-link-left">Change Orders</span>
                ${pendingCos > 0 ? `<span class="sidebar-count" style="background: var(--amber-soft); color: var(--amber);">${pendingCos}</span>` : ''}
              </button>
              <button type="button" class="sidebar-link ${state.wsView === 'settings' ? 'is-active' : ''}" id="nav-ws-settings" data-ws-nav="settings">
                <span class="sidebar-link-left">API &amp; Settings</span>
              </button>
            </nav>
          </div>

          <div class="sidebar-footer">
            <div class="studio-badge-card">
              <span class="studio-name">${escapeHtml(agencyName)}</span>
              <span class="studio-user">${escapeHtml(user.name || '')} · ${escapeHtml(user.email || '')}</span>
              <span class="studio-rate">Default Rate: ${escapeHtml(formatCurrency(user.hourlyRate || 165, currency))}/hr</span>
            </div>
            <button type="button" class="btn btn-subtle btn-sm btn-block" id="sidebar-logout-btn">Sign Out</button>
          </div>
        </aside>

        <main class="workspace-main" id="workspace-main">
          ${mainContent}
        </main>
      </div>
    `;

    bindWorkspaceEvents();
  }

  function renderOverviewCanvas(currency) {
    const m = state.dashboard?.metrics || state.dashboard?.stats || {};
    const projects = state.projects || [];
    const recentActivity = state.dashboard?.recentAuditLogs || state.dashboard?.recentActivity || [];

    const totalProtected = Number(m.totalProtectedRevenue ?? m.totalContractValue ?? 0);
    const approvedCoVal = Number(m.approvedChangeOrderRevenue ?? m.approvedChangeOrderValue ?? 0);
    const pendingCoVal = Number(m.pendingChangeOrderRevenue ?? m.pendingChangeOrderValue ?? 0);
    const avgScore = Math.round(Number(m.averageClarityScore ?? m.avgClarityScore ?? 0));
    const avgTone = getScoreTone(avgScore);
    const totalLogged = Number(m.totalLoggedHours ?? m.totalHoursLogged ?? 0);
    const totalBudgeted = Number(m.totalBudgetedHours ?? m.totalHoursBudgeted ?? 0);
    const activeCount = Number(m.activeProjects ?? projects.length);
    const hardenedValue = projects
      .filter((p) => getProjectScore(p) >= 70)
      .reduce((sum, p) => sum + getProjectRevisedTotal(p), 0);
    const protectedPct =
      m.protectedRevenuePct ??
      (totalProtected > 0 ? Math.round((hardenedValue / totalProtected) * 100) : 0);

    const projectRows =
      projects.length === 0
        ? `<tr><td colspan="6" style="text-align:center; padding: 32px; color: var(--ink-tertiary);">No engagements yet. Click “+ New Engagement” to lock your first scope.</td></tr>`
        : projects
            .map((p) => {
              const score = getProjectScore(p);
              const tone = getScoreTone(score);
              const budgeted = Number(p.budgetedHours || 0);
              const logged = getLoggedHours(p);
              const burnPct = budgeted > 0 ? Math.min(100, Math.round((logged / budgeted) * 100)) : 0;
              const burnTone = burnPct >= 95 ? 'crimson' : burnPct >= 75 ? 'amber' : 'emerald';
              const pendingCount = getProjectPendingCoCount(p);
              const revisedTotal = getProjectRevisedTotal(p);

              return `
                <tr class="is-clickable" data-open-project="${escapeHtml(p.id)}">
                  <td>
                    <span class="cell-title">${escapeHtml(p.title)}</span>
                    <span class="cell-sub">${escapeHtml(p.clientName)}${p.clientCompany ? ` · ${escapeHtml(p.clientCompany)}` : ''}</span>
                  </td>
                  <td class="font-mono">
                    <strong>${escapeHtml(formatCurrency(revisedTotal, currency))}</strong>
                    <span class="cell-sub">Base ${escapeHtml(formatCurrency(p.baseFee, currency))}</span>
                  </td>
                  <td>
                    <div class="burn-cell">
                      <div class="burn-top">
                        <span>${formatNumber(logged)}h / ${formatNumber(budgeted)}h</span>
                        <span>${burnPct}%</span>
                      </div>
                      <div class="meter-track">
                        <div class="meter-fill fill-${burnTone}" style="width: ${burnPct}%;"></div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span class="badge badge-${tone} font-mono">${score}/100</span>
                  </td>
                  <td>
                    ${
                      pendingCount > 0
                        ? `<span class="badge badge-amber font-mono">${pendingCount} pending</span>`
                        : `<span class="text-tertiary font-mono" style="font-size:12px;">0 pending</span>`
                    }
                  </td>
                  <td style="text-align:right;">
                    <button type="button" class="btn btn-subtle btn-xs" data-open-project-btn="${escapeHtml(p.id)}">Open →</button>
                  </td>
                </tr>
              `;
            })
            .join('');

    const activityItems =
      recentActivity.length === 0
        ? `<p class="text-tertiary" style="padding: 20px 22px; font-size: 13.5px;">No audit events recorded yet.</p>`
        : `<div class="ledger-list">
            ${recentActivity
              .slice(0, 10)
              .map((ev) => {
                const actionLabel = formatAuditActionLabel(ev.action || ev.type || ev.event);
                const detail = formatAuditDetailText(ev, currency);
                const actor = ev.actor || ev.userName || '';
                const ts = ev.createdAt || ev.timestamp;
                return `
                  <div class="ledger-item">
                    <span class="ledger-action">${escapeHtml(actionLabel)}</span>
                    ${detail ? `<span class="ledger-detail">${escapeHtml(detail)}</span>` : ''}
                    <span class="ledger-meta">${escapeHtml(actor ? `${actor} · ` : '')}${escapeHtml(formatDateTime(ts))}</span>
                  </div>
                `;
              })
              .join('')}
          </div>`;

    return `
      <header class="ws-header">
        <div>
          <span class="eyebrow" style="margin-bottom: 6px;">${escapeHtml(state.user?.agencyName || 'Studio Workspace')}</span>
          <h1 class="ws-title">Studio Overview</h1>
          <p class="ws-subtitle">Protected contract ledger, scope clarity health, and active change-order approvals.</p>
        </div>
        <div class="ws-actions">
          <button type="button" class="btn btn-secondary" id="overview-open-auditor-btn">Open Scope Auditor</button>
          <button type="button" class="btn btn-primary" id="overview-new-project-btn">+ New Engagement</button>
        </div>
      </header>

      <section class="kpi-strip" aria-label="Executive metrics">
        <div class="kpi-cell">
          <span class="kpi-label">Protected Contract Value</span>
          <span class="kpi-value">${escapeHtml(formatCurrency(totalProtected, currency))}</span>
          <span class="kpi-sub">Base ${escapeHtml(formatCurrency(m.totalContractValue ?? totalProtected, currency))} · ${escapeHtml(String(protectedPct))}% tracked</span>
        </div>
        <div class="kpi-cell">
          <span class="kpi-label">Approved Change Orders</span>
          <span class="kpi-value is-emerald">${escapeHtml(formatCurrency(approvedCoVal, currency, { signed: true }))}</span>
          <span class="kpi-sub">${escapeHtml(String(m.approvedChangeOrdersCount ?? 0))} signed change orders</span>
        </div>
        <div class="kpi-cell">
          <span class="kpi-label">Pending Client Approvals</span>
          <span class="kpi-value is-amber">${escapeHtml(formatCurrency(pendingCoVal, currency))}</span>
          <span class="kpi-sub">${escapeHtml(String(m.pendingChangeOrdersCount ?? 0))} awaiting client signature</span>
        </div>
        <div class="kpi-cell">
          <span class="kpi-label">Avg Scope Clarity Score</span>
          <span class="kpi-value" style="color: ${getScoreColorHex(avgScore)};">${avgScore}<span style="font-size:15px; color:var(--ink-tertiary);">/100</span></span>
          <span class="kpi-sub">${activeCount} active · ${formatNumber(totalLogged)}h / ${formatNumber(totalBudgeted)}h</span>
        </div>
      </section>

      <div class="overview-grid">
        <section class="paper">
          <div class="section-card-head">
            <h2 class="section-card-title">Engagement Health</h2>
            <button type="button" class="btn btn-ghost btn-xs" id="overview-view-all-projects">View All →</button>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Engagement</th>
                  <th>Contract Value</th>
                  <th>Hours Burn</th>
                  <th>Clarity</th>
                  <th>Change Orders</th>
                  <th style="text-align:right;">Action</th>
                </tr>
              </thead>
              <tbody>${projectRows}</tbody>
            </table>
          </div>
        </section>

        <section class="paper">
          <div class="section-card-head">
            <h2 class="section-card-title">Recent Audit Ledger</h2>
            <span class="badge badge-${avgTone} font-mono">Live</span>
          </div>
          ${activityItems}
        </section>
      </div>
    `;
  }

  function renderProjectsListCanvas(currency) {
    const query = state.projectFilter.query.trim().toLowerCase();
    const statusFilter = state.projectFilter.status;

    const filtered = (state.projects || []).filter((p) => {
      const matchesQuery =
        !query ||
        String(p.title || '').toLowerCase().includes(query) ||
        String(p.clientName || '').toLowerCase().includes(query) ||
        String(p.clientCompany || '').toLowerCase().includes(query) ||
        String(p.clientEmail || '').toLowerCase().includes(query);
      const score = getProjectScore(p);
      const matchesStatus =
        statusFilter === 'all' ||
        (statusFilter === 'high-clarity' && score >= 80) ||
        (statusFilter === 'needs-audit' && score < 80) ||
        (statusFilter === 'pending-co' && getProjectPendingCoCount(p) > 0);
      return matchesQuery && matchesStatus;
    });

    const rows =
      filtered.length === 0
        ? `<tr><td colspan="7" style="text-align:center; padding: 36px; color: var(--ink-tertiary);">No engagements match this filter.</td></tr>`
        : filtered
            .map((p) => {
              const score = getProjectScore(p);
              const tone = getScoreTone(score);
              const revised = getProjectRevisedTotal(p);
              const budgeted = Number(p.budgetedHours || 0);
              const logged = getLoggedHours(p);
              const burnPct = budgeted > 0 ? Math.min(100, Math.round((logged / budgeted) * 100)) : 0;
              const burnTone = burnPct >= 95 ? 'crimson' : burnPct >= 75 ? 'amber' : 'emerald';
              const coCount = Number(p.changeOrdersCount ?? (p.changeOrders ? p.changeOrders.length : 0));

              return `
                <tr class="is-clickable" data-open-project="${escapeHtml(p.id)}">
                  <td>
                    <span class="cell-title">${escapeHtml(p.title)}</span>
                    <span class="cell-sub">${escapeHtml(p.clientName)} · ${escapeHtml(p.clientEmail || '')}</span>
                  </td>
                  <td class="font-mono">
                    <strong>${escapeHtml(formatCurrency(revised, currency))}</strong>
                    <span class="cell-sub">Base ${escapeHtml(formatCurrency(p.baseFee, currency))}</span>
                  </td>
                  <td>
                    <div class="burn-cell">
                      <div class="burn-top">
                        <span>${formatNumber(logged)}h / ${formatNumber(budgeted)}h</span>
                        <span>${burnPct}%</span>
                      </div>
                      <div class="meter-track">
                        <div class="meter-fill fill-${burnTone}" style="width:${burnPct}%;"></div>
                      </div>
                    </div>
                  </td>
                  <td class="font-mono">${escapeHtml(String(p.revisionCap ?? 2))} rounds</td>
                  <td><span class="badge badge-${tone} font-mono">${score}/100</span></td>
                  <td class="font-mono">${coCount} total</td>
                  <td style="text-align:right; white-space:nowrap;">
                    <button type="button" class="btn btn-subtle btn-xs" data-open-project-btn="${escapeHtml(p.id)}">Open</button>
                    <button type="button" class="btn btn-ghost btn-xs" data-export-csv-id="${escapeHtml(p.id)}">CSV</button>
                  </td>
                </tr>
              `;
            })
            .join('');

    return `
      <header class="ws-header">
        <div>
          <span class="eyebrow" style="margin-bottom: 6px;">Client Contracts</span>
          <h1 class="ws-title">Engagements</h1>
          <p class="ws-subtitle">Manage SOW boundaries, hours burn, and change orders for every client engagement.</p>
        </div>
        <div class="ws-actions">
          <button type="button" class="btn btn-primary" id="projects-new-btn">+ New Engagement</button>
        </div>
      </header>

      <div class="toolbar-row">
        <input
          type="search"
          id="projects-search-input"
          class="input"
          style="max-width: 320px;"
          placeholder="Search engagements or clients…"
          value="${escapeHtml(state.projectFilter.query)}"
        />
        <div class="filter-pills">
          <button type="button" class="preset-btn ${statusFilter === 'all' ? 'is-active' : ''}" data-proj-filter="all">All (${state.projects.length})</button>
          <button type="button" class="preset-btn ${statusFilter === 'needs-audit' ? 'is-active' : ''}" data-proj-filter="needs-audit">Needs Hardening</button>
          <button type="button" class="preset-btn ${statusFilter === 'high-clarity' ? 'is-active' : ''}" data-proj-filter="high-clarity">Clarity 80+</button>
          <button type="button" class="preset-btn ${statusFilter === 'pending-co' ? 'is-active' : ''}" data-proj-filter="pending-co">Pending COs</button>
        </div>
      </div>

      <section class="paper">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Engagement / Client</th>
                <th>Contract Value</th>
                <th>Hours Burn</th>
                <th>Revision Cap</th>
                <th>Clarity Score</th>
                <th>Change Orders</th>
                <th style="text-align:right;">Actions</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </section>
    `;
  }

  function renderProjectDetailCanvas(project, currency) {
    const analysis = state.projectLiveAnalysis || state.currentProjectAnalysis || project.analysis;
    const score = getProjectScore(project, analysis);
    const tone = getScoreTone(score);
    const approvedCoTotal = getProjectApprovedCoTotal(project);
    const revisedTotal = getProjectRevisedTotal(project);
    const hoursLogged = getLoggedHours(project);
    const budgetedHours = Number(project.budgetedHours || 0);
    const effectiveRate = hoursLogged > 0 ? Math.round(revisedTotal / hoursLogged) : Number(project.hourlyRate || 0);
    const changeOrders = Array.isArray(project.changeOrders) ? project.changeOrders : [];
    const auditLog = Array.isArray(project.auditLogs)
      ? project.auditLogs
      : Array.isArray(project.auditLog)
        ? project.auditLog
        : [];
    const tab = state.currentProjectTab;

    let tabBody = '';
    if (tab === 'sow') {
      const canHarden = Boolean(analysis && analysis.hardenedText);
      tabBody = `
        <div class="print-only-header">
          <div style="font-size: 11pt; text-transform: uppercase; letter-spacing: 0.08em; color: #0F5132;">
            ${escapeHtml(state.user?.agencyName || 'ScopeLock Studio')} — Statement of Work
          </div>
          <div style="font-size: 20pt; margin-top: 4px;">${escapeHtml(project.title)}</div>
          <div style="font-size: 10.5pt; color: #52525B; margin-top: 4px;">
            Client: ${escapeHtml(project.clientName)} (${escapeHtml(project.clientEmail || '')}) · Contract Total: ${escapeHtml(formatCurrency(revisedTotal, currency))} · Revision Cap: ${escapeHtml(String(project.revisionCap ?? 2))} rounds
          </div>
        </div>

        <div class="auditor-workbench">
          <div class="auditor-pane auditor-pane-left">
            <div class="pane-topbar">
              <span class="pane-title">Editable Statement of Work</span>
              <div class="inline-num-field no-print">
                <label for="project-revision-cap">Revision Cap</label>
                <input
                  type="number"
                  min="0"
                  max="20"
                  id="project-revision-cap"
                  value="${escapeHtml(state.projectRevCapDraft)}"
                />
              </div>
            </div>

            <textarea
              id="project-sow-textarea"
              class="textarea textarea-mono"
              rows="16"
              aria-label="Project Statement of Work text"
            >${escapeHtml(state.projectSowDraft)}</textarea>

            <div class="auditor-action-bar no-print">
              <button type="button" class="btn btn-primary" id="project-harden-save-btn" ${!canHarden ? 'disabled' : ''}>
                Auto-Harden &amp; Save SOW
              </button>
              <button type="button" class="btn btn-secondary" id="project-save-sow-btn">Save SOW Changes</button>
              <button type="button" class="btn btn-subtle" id="project-reanalyze-btn">Re-Run Audit</button>
            </div>

            <div class="stone-well no-print" style="padding: 12px 14px; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between;">
              <span class="font-mono text-tertiary" style="font-size: 11.5px;">DOCUMENT &amp; CLIENT HANDOFF</span>
              <div style="display:flex; flex-wrap:wrap; gap:8px;">
                <button type="button" class="btn btn-secondary btn-xs" id="project-print-btn">Print / Save Contract</button>
                <button type="button" class="btn btn-secondary btn-xs" id="project-export-csv-btn">Export CSV</button>
                <button type="button" class="btn btn-secondary btn-xs" id="project-export-json-btn">Export JSON</button>
                <button type="button" class="btn btn-primary btn-xs" id="project-gmail-sow-btn">Create Gmail Draft</button>
              </div>
            </div>
          </div>

          <div class="auditor-pane auditor-pane-right">
            ${renderAnalysisReport(analysis)}
          </div>
        </div>
      `;
    } else if (tab === 'change-orders') {
      const coCards =
        changeOrders.length === 0
          ? `<div class="paper" style="padding: 36px; text-align:center;">
              <p style="font-weight: 600; margin-bottom: 6px;">No change orders logged for this engagement yet.</p>
              <p class="text-muted" style="font-size: 13.5px; margin-bottom: 16px;">Log out-of-scope requests to generate a shareable client approval portal and SHA-256 receipt.</p>
              <button type="button" class="btn btn-primary btn-sm" id="empty-log-co-btn">+ Log First Change Order</button>
            </div>`
          : `<div class="co-list">
              ${changeOrders.map((co) => renderChangeOrderCard(co, project, currency)).join('')}
            </div>`;

      tabBody = `
        <div class="toolbar-row">
          <div>
            <h2 class="section-card-title" style="font-size: 17px;">Change Order Ledger</h2>
            <p class="text-muted" style="font-size: 13.5px;">Track cost, hours, and schedule deltas with cryptographic client approval receipts.</p>
          </div>
          <button type="button" class="btn btn-primary" id="project-new-co-btn">+ Log Change Order</button>
        </div>
        ${coCards}
      `;
    } else if (tab === 'deliverables') {
      const deliverables = normalizeDeliverables(project.deliverables);
      const exclusions = normalizeExclusions(project.exclusions);
      const milestones = normalizeMilestones(project.milestones);
      const burnPct = budgetedHours > 0 ? Math.min(100, Math.round((hoursLogged / budgetedHours) * 100)) : 0;
      const burnTone = burnPct >= 95 ? 'crimson' : burnPct >= 75 ? 'amber' : 'emerald';
      const remainingHours = Math.max(0, budgetedHours - hoursLogged);

      tabBody = `
        <div class="deliverables-grid">
          <div class="deliverables-stack">
            <section class="paper list-sheet">
              <div class="pane-topbar">
                <h2 class="section-card-title">Included Deliverables</h2>
                <span class="badge badge-emerald font-mono">${deliverables.length} items</span>
              </div>
              ${
                deliverables.length === 0
                  ? `<p class="text-tertiary" style="font-size: 13.5px;">No structured deliverables added yet.</p>`
                  : deliverables
                      .map(
                        (d) => `
                          <div class="deliverable-row">
                            <div>
                              <div style="font-weight: 600; font-size: 14px;">${escapeHtml(d.title)}</div>
                              ${
                                d.criteria
                                  ? `<div class="text-muted" style="font-size: 13px; margin-top: 3px;">${escapeHtml(d.criteria)}</div>`
                                  : ''
                              }
                              ${
                                d.dueDate
                                  ? `<div class="font-mono text-tertiary" style="font-size: 11.5px; margin-top: 4px;">Target: ${escapeHtml(formatDate(d.dueDate))}</div>`
                                  : ''
                              }
                            </div>
                            ${getStatusBadge(d.status)}
                          </div>
                        `
                      )
                      .join('')
              }
            </section>

            <section class="paper list-sheet">
              <div class="pane-topbar">
                <h2 class="section-card-title">Explicit Out-of-Scope Exclusions</h2>
                <span class="badge badge-amber font-mono">${exclusions.length} boundaries</span>
              </div>
              ${
                exclusions.length === 0
                  ? `<p class="text-tertiary" style="font-size: 13.5px;">No explicit exclusions defined. Add exclusions to strengthen scope defense.</p>`
                  : exclusions
                      .map(
                        (ex) => `
                          <div class="exclusion-item">
                            <span style="font-weight:700;">—</span>
                            <span>${escapeHtml(ex)}</span>
                          </div>
                        `
                      )
                      .join('')
              }
            </section>

            <section class="paper">
              <div class="section-card-head">
                <h2 class="section-card-title">Payment Milestones</h2>
                <span class="font-mono text-tertiary" style="font-size: 12px;">Base Fee ${escapeHtml(formatCurrency(project.baseFee, currency))}</span>
              </div>
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Milestone</th>
                      <th>Amount</th>
                      <th>Due Date</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${
                      milestones.length === 0
                        ? `<tr><td colspan="4" class="text-tertiary" style="text-align:center; padding: 24px;">No milestones configured.</td></tr>`
                        : milestones
                            .map(
                              (m) => `
                                <tr>
                                  <td style="font-weight: 600;">${escapeHtml(m.title)}</td>
                                  <td class="font-mono">${m.amount !== null ? escapeHtml(formatCurrency(m.amount, currency)) : m.percentage ? `${escapeHtml(m.percentage)}%` : '—'}</td>
                                  <td class="text-muted">${escapeHtml(m.due ? formatDate(m.due) : '—')}</td>
                                  <td>${getStatusBadge(m.status)}</td>
                                </tr>
                              `
                            )
                            .join('')
                    }
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <div class="deliverables-stack">
            <section class="paper list-sheet">
              <div class="pane-topbar">
                <h2 class="section-card-title">Hours Burn &amp; Effective Rate</h2>
                <span class="badge badge-${burnTone} font-mono">${burnPct}% burned</span>
              </div>

              <div class="burn-cell" style="min-width: 0;">
                <div class="burn-top">
                  <span>${formatNumber(hoursLogged)}h logged</span>
                  <span>${formatNumber(budgetedHours)}h budgeted</span>
                </div>
                <div class="meter-track" style="height: 8px;">
                  <div class="meter-fill fill-${burnTone}" style="width: ${burnPct}%;"></div>
                </div>
              </div>

              <div class="form-grid-2" style="padding: 12px; background: var(--bg-stone); border-radius: 8px; border: 1px solid var(--border-hairline);">
                <div>
                  <div class="co-impact-label">Effective Rate</div>
                  <div class="co-impact-val" style="color: ${effectiveRate < Number(project.hourlyRate || 0) ? 'var(--amber)' : 'var(--brand)'};">
                    ${escapeHtml(formatCurrency(effectiveRate, currency))}/hr
                  </div>
                  <div class="text-tertiary" style="font-size: 11.5px;">Target ${escapeHtml(formatCurrency(project.hourlyRate || 0, currency))}/hr</div>
                </div>
                <div>
                  <div class="co-impact-label">Remaining Budget</div>
                  <div class="co-impact-val">${formatNumber(remainingHours)}h</div>
                  <div class="text-tertiary" style="font-size: 11.5px;">Cap: ${escapeHtml(String(project.revisionCap ?? 2))} rev rounds</div>
                </div>
              </div>

              <form id="log-hours-form" style="display:flex; flex-direction:column; gap:12px; padding-top: 8px; border-top: 1px solid var(--border-hairline);">
                <div class="pane-title">Log Time Entry</div>
                <div class="field">
                  <label class="field-label" for="log-hours-delta">Hours to Add</label>
                  <input type="number" step="0.5" min="0.5" max="200" id="log-hours-delta" class="input font-mono" placeholder="e.g. 3.5" required />
                </div>
                <div class="field">
                  <label class="field-label" for="log-hours-note">Work Note</label>
                  <input type="text" id="log-hours-note" class="input" placeholder="e.g. Treasury permissions QA pass" required />
                </div>
                <button type="submit" class="btn btn-primary btn-block" id="log-hours-submit">+ Log Hours</button>
              </form>
            </section>

            <section class="paper list-sheet">
              <div class="pane-title">Engagement Administration</div>
              <p class="text-muted" style="font-size: 13px;">
                Timeline: ${escapeHtml(formatDate(project.startDate))} → ${escapeHtml(formatDate(project.targetEndDate || project.endDate))}
              </p>
              <button type="button" class="btn btn-danger btn-sm" id="project-delete-btn">Delete Engagement</button>
            </section>
          </div>
        </div>
      `;
    } else if (tab === 'audit') {
      tabBody = `
        <section class="paper">
          <div class="section-card-head">
            <div>
              <h2 class="section-card-title">Tamper-Evident Audit Trail</h2>
              <p class="text-muted" style="font-size: 13px; margin-top: 2px;">Chronological record of SOW edits, clause hardening, hours logged, client signatures, and Gmail drafts.</p>
            </div>
            <span class="badge badge-stone font-mono">${auditLog.length} entries</span>
          </div>
          ${
            auditLog.length === 0
              ? `<p class="text-tertiary" style="padding: 28px; text-align:center;">No audit entries recorded for this project yet.</p>`
              : `<div class="ledger-list">
                  ${auditLog
                    .map((ev) => {
                      const action = formatAuditActionLabel(ev.action || ev.type || ev.event);
                      const detail = formatAuditDetailText(ev, currency);
                      const actor = ev.actor || ev.userName || '';
                      const hash = ev.hash || ev.approvalHash || ev.details?.approvalHash || '';
                      return `
                        <div class="ledger-item">
                          <span class="ledger-action">${escapeHtml(action)}</span>
                          ${detail ? `<span class="ledger-detail">${escapeHtml(detail)}</span>` : ''}
                          ${hash ? `<span class="receipt-hash">SHA-256: ${escapeHtml(hash)}</span>` : ''}
                          <span class="ledger-meta">${escapeHtml(actor ? `${actor} · ` : '')}${escapeHtml(formatDateTime(ev.createdAt || ev.timestamp))}</span>
                        </div>
                      `;
                    })
                    .join('')}
                </div>`
          }
        </section>
      `;
    }

    return `
      <div class="breadcrumb no-print">
        <button type="button" id="breadcrumb-projects-btn">Engagements</button>
        <span>/</span>
        <span>${escapeHtml(project.title)}</span>
      </div>

      <header class="ws-header">
        <div>
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom: 6px;">
            <span class="badge badge-${tone} font-mono">Clarity ${score}/100</span>
            ${getStatusBadge(project.status)}
            <span class="text-muted" style="font-size: 13.5px;">${escapeHtml(project.clientName)}${project.clientCompany ? ` (${escapeHtml(project.clientCompany)})` : ''}${project.clientEmail ? ` · ${escapeHtml(project.clientEmail)}` : ''}</span>
          </div>
          <h1 class="ws-title">${escapeHtml(project.title)}</h1>
          ${project.summary ? `<p class="ws-subtitle">${escapeHtml(project.summary)}</p>` : ''}
        </div>
        <div class="ws-actions no-print">
          <button type="button" class="btn btn-secondary" id="project-top-gmail-btn">Draft Gmail</button>
          <button type="button" class="btn btn-primary" id="project-top-co-btn">+ Log Change Order</button>
        </div>
      </header>

      <section class="project-metrics-bar" aria-label="Engagement financials">
        <div class="metric-mini">
          <span class="metric-mini-label">Base Fee</span>
          <span class="metric-mini-val">${escapeHtml(formatCurrency(project.baseFee, currency))}</span>
        </div>
        <div class="metric-mini">
          <span class="metric-mini-label">Approved COs</span>
          <span class="metric-mini-val" style="color: var(--brand);">${escapeHtml(formatCurrency(approvedCoTotal, currency, { signed: true }))}</span>
        </div>
        <div class="metric-mini">
          <span class="metric-mini-label">Revised Total</span>
          <span class="metric-mini-val">${escapeHtml(formatCurrency(revisedTotal, currency))}</span>
        </div>
        <div class="metric-mini">
          <span class="metric-mini-label">Hours Burn</span>
          <span class="metric-mini-val">${formatNumber(hoursLogged)} / ${formatNumber(budgetedHours)}h</span>
        </div>
        <div class="metric-mini">
          <span class="metric-mini-label">Effective Rate</span>
          <span class="metric-mini-val">${escapeHtml(formatCurrency(effectiveRate, currency))}/h</span>
        </div>
        <div class="metric-mini">
          <span class="metric-mini-label">Revision Cap</span>
          <span class="metric-mini-val">${escapeHtml(String(project.revisionCap ?? 2))} rounds</span>
        </div>
      </section>

      <div class="tabs-bar no-print" role="tablist">
        <button type="button" role="tab" aria-selected="${tab === 'sow'}" class="tab-btn ${tab === 'sow' ? 'is-active' : ''}" id="tab-sow" data-project-tab="sow">
          SOW &amp; Risk Audit
        </button>
        <button type="button" role="tab" aria-selected="${tab === 'change-orders'}" class="tab-btn ${tab === 'change-orders' ? 'is-active' : ''}" id="tab-change-orders" data-project-tab="change-orders">
          Change Orders <span class="sidebar-count">${changeOrders.length}</span>
        </button>
        <button type="button" role="tab" aria-selected="${tab === 'deliverables'}" class="tab-btn ${tab === 'deliverables' ? 'is-active' : ''}" id="tab-deliverables" data-project-tab="deliverables">
          Deliverables &amp; Milestones
        </button>
        <button type="button" role="tab" aria-selected="${tab === 'audit'}" class="tab-btn ${tab === 'audit' ? 'is-active' : ''}" id="tab-audit" data-project-tab="audit">
          Audit Trail <span class="sidebar-count">${auditLog.length}</span>
        </button>
      </div>

      <div id="project-tab-content">${tabBody}</div>
    `;
  }

  function renderChangeOrderCard(co, project, currency, { showProjectRef = false } = {}) {
    const portalPath = getPortalPath(co, project);
    const fullPortalUrl = getFullPortalUrl(co, project);
    const code = co.code || `CO-${String(co.id || '').slice(0, 6).toUpperCase()}`;
    const fee = getCoFee(co);
    const hours = getCoHours(co);
    const days = getCoDays(co);
    const signerName = getCoSignerName(co);
    const decidedAt = getCoDecidedAt(co);
    const comment = getCoComment(co);

    return `
      <article class="co-card" data-co-id="${escapeHtml(co.id)}">
        <div class="co-card-top">
          <div>
            <div style="display:flex; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom: 4px;">
              <span class="co-code">${escapeHtml(code)}</span>
              ${getStatusBadge(co.status)}
              ${
                showProjectRef && project
                  ? `<button type="button" class="btn btn-ghost btn-xs" data-open-project-btn="${escapeHtml(project.id)}">${escapeHtml(project.title)} · ${escapeHtml(project.clientName)}</button>`
                  : ''
              }
            </div>
            <h3 class="co-title">${escapeHtml(co.title)}</h3>
            <p class="text-tertiary" style="font-size: 12.5px; margin-top: 3px;">
              Client: ${escapeHtml(co.requestedBy || project?.clientName || 'Client Stakeholder')} · Logged ${escapeHtml(formatDate(co.createdAt))}
            </p>
          </div>
          <div class="font-mono" style="text-align:right;">
            <div style="font-size: 20px; font-weight: 600; color: var(--brand);">
              ${escapeHtml(formatCurrency(fee, currency, { signed: true }))}
            </div>
            <div style="font-size: 12px; color: var(--ink-tertiary);">
              +${formatNumber(hours)} hrs · +${formatNumber(days)} days
            </div>
          </div>
        </div>

        ${co.description ? `<p style="font-size: 14px; color: var(--ink-secondary); line-height: 1.6;">${escapeHtml(co.description)}</p>` : ''}
        ${
          co.rationale
            ? `<div class="stone-well" style="padding: 10px 14px; font-size: 13px; color: var(--ink-secondary);">
                <strong style="color: var(--ink-primary);">Scope Boundary Rationale:</strong> ${escapeHtml(co.rationale)}
              </div>`
            : ''
        }

        ${
          co.approvalHash || signerName
            ? `<div class="receipt-box">
                <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px;">
                  <strong style="color: var(--brand);">Cryptographic Approval Receipt</strong>
                  <span class="font-mono text-muted" style="font-size: 11.5px;">${escapeHtml(formatDateTime(decidedAt))}</span>
                </div>
                <div>Signed by <strong>${escapeHtml(signerName || 'Client Stakeholder')}</strong>${co.signerTitle ? ` (${escapeHtml(co.signerTitle)})` : ''}${comment ? ` — “${escapeHtml(comment)}”` : ''}</div>
                ${co.approvalHash ? `<div class="receipt-hash">SHA-256: ${escapeHtml(co.approvalHash)}</div>` : ''}
              </div>`
            : ''
        }

        <div class="co-actions-row no-print">
          <div class="co-actions-group">
            ${
              portalPath
                ? `<a href="${escapeHtml(portalPath)}" target="_blank" rel="noopener" class="btn btn-primary btn-xs" id="co-open-portal-${escapeHtml(co.id)}">Open Client Portal ↗</a>
                   <button type="button" class="btn btn-secondary btn-xs" data-copy-portal="${escapeHtml(fullPortalUrl)}">Copy Portal Link</button>`
                : ''
            }
            <button
              type="button"
              class="btn btn-subtle btn-xs"
              data-gmail-co-id="${escapeHtml(co.id)}"
              data-gmail-project-id="${escapeHtml(project?.id || co.projectId || '')}"
            >Draft Approval Email in Gmail</button>
          </div>
          <div class="co-actions-group">
            ${
              co.status !== 'approved'
                ? `<button type="button" class="btn btn-ghost btn-xs" data-co-status="approved" data-co-target="${escapeHtml(co.id)}">Mark Approved</button>`
                : ''
            }
            ${
              co.status !== 'pending'
                ? `<button type="button" class="btn btn-ghost btn-xs" data-co-status="pending" data-co-target="${escapeHtml(co.id)}">Reset Pending</button>`
                : ''
            }
            ${
              co.status !== 'declined'
                ? `<button type="button" class="btn btn-ghost btn-xs" style="color: var(--crimson);" data-co-status="declined" data-co-target="${escapeHtml(co.id)}">Decline</button>`
                : ''
            }
          </div>
        </div>
      </article>
    `;
  }

  function renderAllChangeOrdersCanvas(allCos, currency) {
    const filter = state.coFilter;
    const filtered = allCos.filter((c) => filter === 'all' || c.status === filter);
    const approvedSum = allCos.filter((c) => c.status === 'approved').reduce((s, c) => s + getCoFee(c), 0);
    const pendingSum = allCos.filter((c) => c.status === 'pending').reduce((s, c) => s + getCoFee(c), 0);

    return `
      <header class="ws-header">
        <div>
          <span class="eyebrow" style="margin-bottom: 6px;">Studio Change-Order Ledger</span>
          <h1 class="ws-title">Change Orders</h1>
          <p class="ws-subtitle">
            ${escapeHtml(formatCurrency(approvedSum, currency))} approved · ${escapeHtml(formatCurrency(pendingSum, currency))} awaiting client portal sign-off.
          </p>
        </div>
        <div class="ws-actions">
          <button type="button" class="btn btn-primary" id="all-cos-new-btn" ${state.projects.length === 0 ? 'disabled' : ''}>+ Log Change Order</button>
        </div>
      </header>

      <div class="toolbar-row">
        <div class="filter-pills">
          ${['all', 'pending', 'approved', 'declined']
            .map((key) => {
              const label = key === 'all' ? 'All' : key.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
              const count = key === 'all' ? allCos.length : allCos.filter((c) => c.status === key).length;
              return `<button type="button" class="preset-btn ${filter === key ? 'is-active' : ''}" data-co-filter="${key}">${label} (${count})</button>`;
            })
            .join('')}
        </div>
      </div>

      ${
        !state.allChangeOrdersLoaded
          ? `<div class="paper" style="padding: 40px; text-align:center; color: var(--ink-tertiary);">Loading studio change orders…</div>`
          : filtered.length === 0
            ? `<div class="paper" style="padding: 40px; text-align:center; color: var(--ink-tertiary);">No change orders found in this view.</div>`
            : `<div class="co-list">${filtered.map((co) => renderChangeOrderCard(co, co._project, currency, { showProjectRef: true })).join('')}</div>`
      }
    `;
  }

  function renderWorkspaceAuditorCanvas() {
    const analysis = state.wsAuditorAnalysis;
    const hardened = analysis?.hardenedText || '';
    const diffMode = state.wsAuditorDiffMode && Boolean(hardened);

    const diffLinesHtml = (orig, hard) => {
      const origSet = new Set(orig.split('\n').map((l) => l.trim()));
      return hard
        .split('\n')
        .map((line) => {
          const isNew = line.trim().length > 0 && !origSet.has(line.trim());
          return isNew
            ? `<span class="diff-line-added">${escapeHtml(line)}</span>`
            : `${escapeHtml(line)}\n`;
        })
        .join('');
    };

    return `
      <header class="ws-header">
        <div>
          <span class="eyebrow" style="margin-bottom: 6px;">Standalone Contract Scanner</span>
          <h1 class="ws-title">Scope Auditor</h1>
          <p class="ws-subtitle">Paste any external client SOW, compare Original vs. Auto-Hardened clauses, and spin up a protected engagement.</p>
        </div>
        <div class="ws-actions">
          ${
            hardened
              ? `<button type="button" class="btn btn-secondary" id="ws-auditor-toggle-diff">${diffMode ? 'Back to Editor' : 'Compare Original vs. Hardened'}</button>
                 <button type="button" class="btn btn-subtle" id="ws-auditor-copy-btn">Copy Hardened Text</button>
                 <button type="button" class="btn btn-primary" id="ws-auditor-create-project-btn">Create Engagement from SOW</button>`
              : ''
          }
        </div>
      </header>

      <div class="preset-bar" style="margin-bottom: 18px;">
        <span class="preset-label">Load Sample:</span>
        ${SOW_PRESETS.map(
          (p) => `<button type="button" class="preset-btn" data-ws-preset="${escapeHtml(p.id)}">${escapeHtml(p.label)}</button>`
        ).join('')}
      </div>

      ${
        diffMode
          ? `
            <div class="diff-grid" style="margin-bottom: 24px;">
              <div class="diff-pane">
                <div class="diff-pane-head">
                  <span>ORIGINAL SOW DRAFT</span>
                  <span>Unprotected</span>
                </div>
                <pre class="diff-pre">${escapeHtml(state.wsAuditorOriginal)}</pre>
              </div>
              <div class="diff-pane">
                <div class="diff-pane-head" style="background: var(--brand-soft); color: var(--brand);">
                  <span>SCOPELOCK AUTO-HARDENED SOW</span>
                  <span>Contract-Grade Clauses Highlighted</span>
                </div>
                <pre class="diff-pre">${diffLinesHtml(state.wsAuditorOriginal, hardened)}</pre>
              </div>
            </div>
          `
          : `
            <div class="auditor-workbench">
              <div class="auditor-pane auditor-pane-left">
                <div class="pane-topbar">
                  <span class="pane-title">External SOW Input</span>
                  <div class="inline-num-field">
                    <label for="ws-auditor-revcap">Revision Cap</label>
                    <input type="number" min="0" max="20" id="ws-auditor-revcap" value="${escapeHtml(state.wsAuditorRevisionCap)}" />
                  </div>
                </div>
                <textarea
                  id="ws-auditor-textarea"
                  class="textarea textarea-mono"
                  rows="16"
                  placeholder="Paste any Statement of Work text here..."
                >${escapeHtml(state.wsAuditorText)}</textarea>
                <div class="auditor-action-bar">
                  <button type="button" class="btn btn-primary" id="ws-auditor-run-btn" ${state.wsAuditorAnalyzing ? 'disabled' : ''}>
                    ${state.wsAuditorAnalyzing ? 'Analyzing…' : 'Analyze Scope'}
                  </button>
                  <button type="button" class="btn btn-secondary" id="ws-auditor-apply-btn" ${!hardened ? 'disabled' : ''}>
                    Apply Auto-Hardened Clauses
                  </button>
                </div>
              </div>

              <div class="auditor-pane auditor-pane-right">
                ${renderAnalysisReport(analysis, { loading: state.wsAuditorAnalyzing })}
              </div>
            </div>
          `
      }
    `;
  }

  function renderSettingsCanvas(user) {
    const apiKey = user.apiKey || 'sl_live_unavailable';
    const maskedKey = apiKey.length > 12 ? `${apiKey.slice(0, 8)}••••••••••••••••${apiKey.slice(-4)}` : '••••••••••••';
    const origin = window.location.origin;

    const curlAnalyze = `curl -sS -X POST "${origin}/api/analyze" \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: ${apiKey}" \\
  -d '{"text":"Full redesign with unlimited revisions as needed."}'`;

    const curlDashboard = `curl -sS "${origin}/api/dashboard" \\
  -H "Authorization: Bearer ${apiKey}"`;

    return `
      <header class="ws-header">
        <div>
          <span class="eyebrow" style="margin-bottom: 6px;">Workspace Configuration</span>
          <h1 class="ws-title">API &amp; Studio Settings</h1>
          <p class="ws-subtitle">Studio defaults, programmatic REST API access, and draft-only Gmail integration.</p>
        </div>
      </header>

      <div class="settings-grid">
        <div class="deliverables-stack">
          <section class="paper list-sheet">
            <h2 class="section-card-title">Studio Profile</h2>
            <div class="form-grid-2">
              <div class="field">
                <span class="field-label">Agency / Studio</span>
                <div class="stone-well" style="padding: 9px 12px; font-weight: 600;">${escapeHtml(user.agencyName || 'Northstar Product Studio')}</div>
              </div>
              <div class="field">
                <span class="field-label">Account Owner</span>
                <div class="stone-well" style="padding: 9px 12px;">${escapeHtml(user.name || '—')}</div>
              </div>
              <div class="field">
                <span class="field-label">Email Address</span>
                <div class="stone-well" style="padding: 9px 12px;">${escapeHtml(user.email || '—')}</div>
              </div>
              <div class="field">
                <span class="field-label">Default Hourly Rate</span>
                <div class="stone-well font-mono" style="padding: 9px 12px;">${escapeHtml(formatCurrency(user.hourlyRate || 165, user.currency || 'USD'))}/hr (${escapeHtml(user.currency || 'USD')})</div>
              </div>
            </div>
          </section>

          <section class="paper list-sheet">
            <div class="pane-topbar">
              <h2 class="section-card-title">Gmail Integration</h2>
              <span class="badge badge-emerald">Draft-Only Mode</span>
            </div>
            <p class="text-muted" style="font-size: 13.5px; line-height: 1.6;">
              ScopeLock connects to Gmail strictly in <strong>Draft-Only Mode</strong>. Whenever you compose a client SOW summary or Change Order approval request, it saves directly to your Gmail Drafts folder so you can review and send manually.
            </p>
          </section>
        </div>

        <section class="paper list-sheet">
          <div class="pane-topbar">
            <h2 class="section-card-title">Personal API Key</h2>
            <span class="badge badge-stone font-mono">REST / CLI</span>
          </div>
          <p class="text-muted" style="font-size: 13.5px;">
            Authenticate automated SOW audits or CLI queries via <code>Authorization: Bearer &lt;key&gt;</code> or <code>x-api-key</code>.
          </p>
          <div class="api-key-box">
            <span style="flex:1;" id="settings-api-key-value">${escapeHtml(state.showApiKey ? apiKey : maskedKey)}</span>
            <button type="button" class="btn btn-secondary btn-xs" id="toggle-api-key-btn">${state.showApiKey ? 'Hide' : 'Reveal'}</button>
            <button type="button" class="btn btn-primary btn-xs" id="copy-api-key-btn">Copy Key</button>
          </div>

          <div style="margin-top: 8px; display:flex; flex-direction:column; gap:12px;">
            <div>
              <div class="pane-topbar" style="margin-bottom: 6px;">
                <span class="pane-title">Audit SOW via cURL</span>
                <button type="button" class="btn btn-ghost btn-xs" id="copy-curl-analyze-btn">Copy</button>
              </div>
              <pre class="code-block">${escapeHtml(curlAnalyze)}</pre>
            </div>
            <div>
              <div class="pane-topbar" style="margin-bottom: 6px;">
                <span class="pane-title">Fetch Studio Dashboard via cURL</span>
                <button type="button" class="btn btn-ghost btn-xs" id="copy-curl-dash-btn">Copy</button>
              </div>
              <pre class="code-block">${escapeHtml(curlDashboard)}</pre>
            </div>
          </div>
        </section>
      </div>
    `;
  }

  function bindWorkspaceEvents() {
    document.querySelectorAll('[data-ws-nav]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const target = btn.dataset.wsNav;
        state.wsView = target;
        state.mobileSidebarOpen = false;
        if (target === 'overview' || target === 'projects' || target === 'change-orders') {
          await refreshDashboard().catch(() => {});
        }
        renderWorkspace();
        if (target === 'change-orders') {
          await loadAllChangeOrders();
          renderWorkspace();
        }
        if (target === 'auditor' && !state.wsAuditorAnalysis) {
          runWorkspaceAuditor();
        }
      });
    });

    document.getElementById('ws-logo-link')?.addEventListener('click', (e) => {
      e.preventDefault();
      state.wsView = 'overview';
      renderWorkspace();
    });

    document.getElementById('mobile-menu-btn')?.addEventListener('click', () => {
      state.mobileSidebarOpen = !state.mobileSidebarOpen;
      renderWorkspace();
    });
    document.getElementById('mobile-close-sidebar')?.addEventListener('click', () => {
      state.mobileSidebarOpen = false;
      renderWorkspace();
    });

    document.getElementById('sidebar-new-project-btn')?.addEventListener('click', () => openNewProjectModal());
    document.getElementById('mobile-new-project-btn')?.addEventListener('click', () => openNewProjectModal());
    document.getElementById('overview-new-project-btn')?.addEventListener('click', () => openNewProjectModal());
    document.getElementById('projects-new-btn')?.addEventListener('click', () => openNewProjectModal());

    document.getElementById('overview-open-auditor-btn')?.addEventListener('click', () => {
      state.wsView = 'auditor';
      renderWorkspace();
      if (!state.wsAuditorAnalysis) runWorkspaceAuditor();
    });
    document.getElementById('overview-view-all-projects')?.addEventListener('click', () => {
      state.wsView = 'projects';
      renderWorkspace();
    });

    document.getElementById('sidebar-logout-btn')?.addEventListener('click', async () => {
      try {
        await api('/api/auth/logout', { method: 'POST', body: {} });
      } catch {
        // ignore
      }
      state.user = null;
      state.dashboard = null;
      state.projects = [];
      state.allChangeOrders = [];
      state.currentProject = null;
      state.mode = 'landing';
      renderLanding();
      runLandingAnalysis();
      showToast('Signed out of ScopeLock');
    });

    document.querySelectorAll('[data-open-project]').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('button, a')) return;
        openProjectDetail(row.dataset.openProject);
      });
    });
    document.querySelectorAll('[data-open-project-btn]').forEach((btn) => {
      btn.addEventListener('click', () => openProjectDetail(btn.dataset.openProjectBtn));
    });
    document.querySelectorAll('[data-export-csv-id]').forEach((btn) => {
      btn.addEventListener('click', () => triggerProjectExport(btn.dataset.exportCsvId, 'csv'));
    });

    document.getElementById('projects-search-input')?.addEventListener('input', (e) => {
      state.projectFilter.query = e.target.value;
      renderWorkspace();
      const input = document.getElementById('projects-search-input');
      if (input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    });
    document.querySelectorAll('[data-proj-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.projectFilter.status = btn.dataset.projFilter;
        renderWorkspace();
      });
    });

    if (state.wsView === 'project-detail' && state.currentProject) {
      const proj = state.currentProject;

      document.getElementById('breadcrumb-projects-btn')?.addEventListener('click', () => {
        state.wsView = 'projects';
        renderWorkspace();
      });

      document.querySelectorAll('[data-project-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.currentProjectTab = btn.dataset.projectTab;
          renderWorkspace();
        });
      });

      document.getElementById('project-top-co-btn')?.addEventListener('click', () => openNewChangeOrderModal(proj));
      document.getElementById('project-new-co-btn')?.addEventListener('click', () => openNewChangeOrderModal(proj));
      document.getElementById('empty-log-co-btn')?.addEventListener('click', () => openNewChangeOrderModal(proj));

      document.getElementById('project-top-gmail-btn')?.addEventListener('click', () => openGmailDraftModalForProject(proj));
      document.getElementById('project-gmail-sow-btn')?.addEventListener('click', () => openGmailDraftModalForProject(proj));

      document.getElementById('project-sow-textarea')?.addEventListener('input', (e) => {
        state.projectSowDraft = e.target.value;
      });
      document.getElementById('project-revision-cap')?.addEventListener('input', (e) => {
        state.projectRevCapDraft = Number(e.target.value || 0);
      });

      document.getElementById('project-reanalyze-btn')?.addEventListener('click', async () => {
        try {
          const analysis = await api('/api/analyze', {
            method: 'POST',
            body: {
              text: state.projectSowDraft,
              revisionCap: state.projectRevCapDraft,
              hasExclusions: normalizeExclusions(proj.exclusions).length > 0,
              hasPaymentSchedule: normalizeMilestones(proj.milestones).length > 0,
              hasChangeRate: Number(proj.hourlyRate || 0) > 0,
            },
          });
          state.projectLiveAnalysis = analysis;
          renderWorkspace();
          showToast(`Scope Clarity Score updated: ${analysis.score}/100`, 'emerald');
        } catch (err) {
          showToast(err.message || 'Audit failed', 'error');
        }
      });

      document.getElementById('project-save-sow-btn')?.addEventListener('click', async () => {
        await saveProjectSow(proj.id, state.projectSowDraft, state.projectRevCapDraft, 'SOW changes saved');
      });

      document.getElementById('project-harden-save-btn')?.addEventListener('click', async () => {
        const analysis = state.projectLiveAnalysis || state.currentProjectAnalysis || proj.analysis;
        if (!analysis?.hardenedText) return;
        const nextCap = Math.max(1, state.projectRevCapDraft || 2);
        await saveProjectSow(proj.id, analysis.hardenedText, nextCap, 'SOW auto-hardened and saved!');
      });

      document.getElementById('project-print-btn')?.addEventListener('click', () => window.print());
      document.getElementById('project-export-csv-btn')?.addEventListener('click', () => triggerProjectExport(proj.id, 'csv'));
      document.getElementById('project-export-json-btn')?.addEventListener('click', () => triggerProjectExport(proj.id, 'json'));

      document.getElementById('log-hours-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const hoursDelta = Number(document.getElementById('log-hours-delta').value);
        const note = document.getElementById('log-hours-note').value.trim();
        if (!hoursDelta || hoursDelta <= 0) {
          showToast('Enter a positive number of hours.', 'error');
          return;
        }
        try {
          const res = await api(`/api/projects/${encodeURIComponent(proj.id)}/hours`, {
            method: 'POST',
            body: { hours: hoursDelta, delta: hoursDelta, hoursDelta, note },
          });
          if (res.project) {
            state.currentProject = res.project;
          }
          await refreshDashboard();
          renderWorkspace();
          showToast(`Logged +${hoursDelta}h to ${proj.title}`, 'emerald');
        } catch (err) {
          showToast(err.message || 'Failed to log hours', 'error');
        }
      });

      document.getElementById('project-delete-btn')?.addEventListener('click', () => openDeleteConfirmModal(proj));
    }

    document.querySelectorAll('[data-copy-portal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        copyToClipboard(btn.dataset.copyPortal, 'Client Portal link copied to clipboard');
      });
    });

    document.querySelectorAll('[data-gmail-co-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const coId = btn.dataset.gmailCoId;
        const projId = btn.dataset.gmailProjectId;
        const proj =
          (state.currentProject && String(state.currentProject.id) === String(projId) ? state.currentProject : null) ||
          state.projects.find((p) => String(p.id) === String(projId));
        const co =
          proj?.changeOrders?.find((c) => String(c.id) === String(coId)) ||
          state.allChangeOrders.find((c) => String(c.id) === String(coId));
        if (co) openGmailDraftModalForChangeOrder(co, proj || co._project);
      });
    });

    document.querySelectorAll('[data-co-status]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const coId = btn.dataset.coTarget;
        const status = btn.dataset.coStatus;
        try {
          await api(`/api/change-orders/${encodeURIComponent(coId)}`, {
            method: 'PATCH',
            body: { status },
          });
          await refreshDashboard();
          if (state.wsView === 'project-detail' && state.currentProject) {
            await openProjectDetail(state.currentProject.id, 'change-orders');
          } else if (state.wsView === 'change-orders') {
            await loadAllChangeOrders();
            renderWorkspace();
          } else {
            renderWorkspace();
          }
          showToast(`Change order marked ${status.replace(/_/g, ' ')}`, 'emerald');
        } catch (err) {
          showToast(err.message || 'Failed to update status', 'error');
        }
      });
    });

    document.querySelectorAll('[data-co-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.coFilter = btn.dataset.coFilter;
        renderWorkspace();
      });
    });
    document.getElementById('all-cos-new-btn')?.addEventListener('click', () => {
      if (state.projects.length > 0) {
        openNewChangeOrderModal(state.projects[0], true);
      }
    });

    if (state.wsView === 'auditor') {
      document.querySelectorAll('[data-ws-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const preset = SOW_PRESETS.find((p) => p.id === btn.dataset.wsPreset);
          if (!preset) return;
          state.wsAuditorText = preset.text;
          state.wsAuditorOriginal = preset.text;
          state.wsAuditorRevisionCap = preset.revisionCap;
          state.wsAuditorDiffMode = false;
          renderWorkspace();
          runWorkspaceAuditor();
        });
      });

      document.getElementById('ws-auditor-textarea')?.addEventListener('input', (e) => {
        state.wsAuditorText = e.target.value;
        state.wsAuditorOriginal = e.target.value;
      });
      document.getElementById('ws-auditor-revcap')?.addEventListener('input', (e) => {
        state.wsAuditorRevisionCap = Number(e.target.value || 0);
      });
      document.getElementById('ws-auditor-run-btn')?.addEventListener('click', runWorkspaceAuditor);
      document.getElementById('ws-auditor-apply-btn')?.addEventListener('click', async () => {
        if (!state.wsAuditorAnalysis?.hardenedText) return;
        state.wsAuditorText = state.wsAuditorAnalysis.hardenedText;
        if (!state.wsAuditorRevisionCap) state.wsAuditorRevisionCap = 2;
        renderWorkspace();
        await runWorkspaceAuditor();
        showToast('Hardened clauses applied', 'emerald');
      });
      document.getElementById('ws-auditor-toggle-diff')?.addEventListener('click', () => {
        state.wsAuditorDiffMode = !state.wsAuditorDiffMode;
        renderWorkspace();
      });
      document.getElementById('ws-auditor-copy-btn')?.addEventListener('click', () => {
        copyToClipboard(state.wsAuditorAnalysis?.hardenedText || state.wsAuditorText, 'Hardened SOW copied');
      });
      document.getElementById('ws-auditor-create-project-btn')?.addEventListener('click', () => {
        openNewProjectModal({ sowText: state.wsAuditorAnalysis?.hardenedText || state.wsAuditorText });
      });
    }

    if (state.wsView === 'settings') {
      const apiKey = state.user?.apiKey || '';
      const origin = window.location.origin;
      document.getElementById('toggle-api-key-btn')?.addEventListener('click', () => {
        state.showApiKey = !state.showApiKey;
        renderWorkspace();
      });
      document.getElementById('copy-api-key-btn')?.addEventListener('click', () => {
        copyToClipboard(apiKey, 'API key copied to clipboard');
      });
      document.getElementById('copy-curl-analyze-btn')?.addEventListener('click', () => {
        copyToClipboard(
          `curl -sS -X POST "${origin}/api/analyze" -H "Content-Type: application/json" -H "x-api-key: ${apiKey}" -d '{"text":"Full redesign with unlimited revisions as needed."}'`,
          'cURL command copied'
        );
      });
      document.getElementById('copy-curl-dash-btn')?.addEventListener('click', () => {
        copyToClipboard(`curl -sS "${origin}/api/dashboard" -H "Authorization: Bearer ${apiKey}"`, 'cURL command copied');
      });
    }
  }

  async function saveProjectSow(projectId, sowText, revisionCap, successMsg) {
    try {
      const res = await api(`/api/projects/${encodeURIComponent(projectId)}`, {
        method: 'PUT',
        body: { sowText, revisionCap },
      });
      state.currentProject = res.project;
      state.currentProjectAnalysis = res.analysis || res.project?.analysis || null;
      state.projectSowDraft = res.project.sowText || sowText;
      state.projectRevCapDraft = Number(res.project.revisionCap ?? revisionCap);
      state.projectLiveAnalysis = state.currentProjectAnalysis;
      await refreshDashboard();
      renderWorkspace();
      showToast(successMsg, 'emerald');
    } catch (err) {
      showToast(err.message || 'Failed to save SOW', 'error');
    }
  }

  async function runWorkspaceAuditor() {
    const text = (state.wsAuditorText || '').trim();
    if (!text) return;
    state.wsAuditorAnalyzing = true;
    renderWorkspace();
    try {
      state.wsAuditorAnalysis = await api('/api/analyze', {
        method: 'POST',
        body: {
          text,
          revisionCap: state.wsAuditorRevisionCap > 0 ? state.wsAuditorRevisionCap : undefined,
        },
      });
    } catch (err) {
      showToast(err.message || 'Scope analysis failed', 'error');
    } finally {
      state.wsAuditorAnalyzing = false;
      renderWorkspace();
    }
  }

  async function triggerProjectExport(projectId, format) {
    try {
      const url = `/api/projects/${encodeURIComponent(projectId)}/export?format=${encodeURIComponent(format)}`;
      const res = await fetch(url, { credentials: 'same-origin' });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `scopelock-project-${projectId}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
      showToast(`Exported ${format.toUpperCase()} contract package`, 'emerald');
    } catch (err) {
      showToast(err.message || 'Could not export file', 'error');
    }
  }

  // --------------------------------------------------------------------------
  // VIEW 3: PUBLIC CLIENT APPROVAL PORTAL (/portal/:token)
  // --------------------------------------------------------------------------
  async function loadPortal(token) {
    state.mode = 'portal';
    state.portalToken = token;
    state.portalLoading = true;
    state.portalError = null;
    document.title = 'Client Approval Portal — ScopeLock';
    renderPortal();

    try {
      const data = await api(`/api/portal/${encodeURIComponent(token)}`);
      state.portalData = data;
      const coTitle = data?.changeOrder?.title || 'Change Order Approval';
      const agency = data?.agency?.agencyName || data?.project?.agencyName || 'ScopeLock';
      document.title = `${coTitle} — ${agency}`;
    } catch (err) {
      state.portalError = err.message || 'Approval portal link not found or expired.';
    } finally {
      state.portalLoading = false;
      renderPortal();
    }
  }

  function renderPortal() {
    if (state.portalLoading) {
      appRoot.innerHTML = `
        <div class="boot-screen">
          ${renderBrandMark()}
          <p class="boot-caption">Loading verified client approval document…</p>
        </div>
      `;
      return;
    }

    if (state.portalError || !state.portalData) {
      appRoot.innerHTML = `
        <div class="portal-shell" id="view-portal">
          <header class="portal-topbar">
            <div class="portal-topbar-inner">
              ${renderBrandMark()}
              <a href="/" class="btn btn-secondary btn-sm">Back to ScopeLock</a>
            </div>
          </header>
          <main class="portal-container">
            <div class="portal-sheet" style="text-align:center; padding: 56px 32px;">
              <h1 class="portal-doc-title">Approval Link Unavailable</h1>
              <p class="text-muted">${escapeHtml(state.portalError || 'This change order link could not be located.')}</p>
              <div>
                <a href="/" class="btn btn-primary" style="margin-top: 8px;">Return to ScopeLock</a>
              </div>
            </div>
          </main>
        </div>
      `;
      return;
    }

    const project = state.portalData.project || {};
    const co = state.portalData.changeOrder || {};
    const agency = state.portalData.agency || {};
    const summary = state.portalData.summary || {};

    const agencyName = agency.agencyName || project.agencyName || 'Northstar Product Studio';
    const currency = project.currency || 'USD';
    const baseFee = Number(summary.originalContractValue ?? project.baseFee ?? 0);
    const prevApproved = Number(summary.previouslyApprovedChangeOrders ?? 0);
    const costDelta = Number(summary.thisChangeOrderFee ?? getCoFee(co));
    const hoursDelta = getCoHours(co);
    const daysDelta = getCoDays(co);
    const revisedTotal =
      typeof summary.newProjectedTotal === 'number'
        ? summary.newProjectedTotal
        : baseFee + prevApproved + (co.status === 'declined' ? 0 : costDelta);

    const exclusions = normalizeExclusions(project.exclusions);
    const deliverables = normalizeDeliverables(project.deliverables);
    const isApproved = co.status === 'approved';
    const isDeclined = co.status === 'declined';
    const signerName = getCoSignerName(co);
    const decidedAt = getCoDecidedAt(co);
    const comment = getCoComment(co);

    appRoot.innerHTML = `
      <div class="portal-shell" id="view-portal">
        <header class="portal-topbar no-print">
          <div class="portal-topbar-inner">
            <div class="portal-agency-mark">
              <span class="portal-agency-name">${escapeHtml(agencyName)}</span>
              <span class="portal-agency-sub">ScopeLock Verified Change-Order Portal</span>
            </div>
            <div style="display:flex; gap:10px; align-items:center;">
              <button type="button" class="btn btn-secondary btn-sm" id="portal-print-top-btn">Print Document</button>
              <a href="/" class="btn btn-ghost btn-sm">ScopeLock Home</a>
            </div>
          </div>
        </header>

        <main class="portal-container">
          <article class="portal-sheet">
            <div class="portal-doc-header">
              <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px;">
                <span class="eyebrow">${escapeHtml(co.code || 'CHANGE ORDER')} · ${escapeHtml(agencyName)}</span>
                ${getStatusBadge(co.status)}
              </div>
              <h1 class="portal-doc-title">${escapeHtml(co.title || 'Change Order Request')}</h1>
              <p class="text-muted" style="font-size: 14.5px;">
                Prepared for <strong>${escapeHtml(project.clientName || 'Client')}</strong>${project.clientCompany ? ` (${escapeHtml(project.clientCompany)})` : ''} regarding <strong>${escapeHtml(project.title || '')}</strong> · Issued ${escapeHtml(formatDate(co.createdAt))}
              </p>
            </div>

            <section class="portal-ledger" aria-label="Financial impact comparison">
              <div class="portal-ledger-cell">
                <span class="portal-ledger-label">Original Contract</span>
                <span class="portal-ledger-val">${escapeHtml(formatCurrency(baseFee, currency))}</span>
                <span class="text-tertiary" style="font-size: 12px;">
                  ${prevApproved > 0 ? `+ ${escapeHtml(formatCurrency(prevApproved, currency))} prior approved COs` : 'Base Statement of Work'}
                </span>
              </div>
              <div class="portal-ledger-cell">
                <span class="portal-ledger-label">Change Order Delta</span>
                <span class="portal-ledger-val">${escapeHtml(formatCurrency(costDelta, currency, { signed: true }))}</span>
                <span class="font-mono text-secondary" style="font-size: 12px;">+${formatNumber(hoursDelta)} hrs · +${formatNumber(daysDelta)} days shift</span>
              </div>
              <div class="portal-ledger-cell">
                <span class="portal-ledger-label">Revised Contract Total</span>
                <span class="portal-ledger-val">${escapeHtml(formatCurrency(revisedTotal, currency))}</span>
                <span style="font-size: 12px; color: var(--brand);">Includes this change order</span>
              </div>
            </section>

            <section>
              <h2 class="portal-section-title">Change Request Scope</h2>
              <p style="font-size: 15px; line-height: 1.65; color: var(--ink-primary);">
                ${escapeHtml(co.description || 'Additional scope work documented under this Change Order.')}
              </p>
              ${
                co.rationale
                  ? `<div class="stone-well" style="padding: 14px 16px; margin-top: 14px; font-size: 13.5px; color: var(--ink-secondary);">
                      <strong style="color: var(--ink-primary);">Out-of-Scope Boundary Reference:</strong> ${escapeHtml(co.rationale)}
                    </div>`
                  : ''
              }
            </section>

            ${
              exclusions.length > 0 || deliverables.length > 0
                ? `<section style="padding-top: 20px; border-top: 1px solid var(--border-hairline);">
                    <h2 class="portal-section-title">Original Contract Reference</h2>
                    ${
                      exclusions.length > 0
                        ? `<p class="text-muted" style="font-size: 13.5px; margin-bottom: 10px;">
                            Original SOW explicit exclusions: ${escapeHtml(exclusions.join(' · '))}
                          </p>`
                        : ''
                    }
                    ${
                      deliverables.length > 0
                        ? `<p class="text-tertiary" style="font-size: 13px;">
                            Base deliverables (${deliverables.length}): ${escapeHtml(deliverables.map((d) => d.title).join(', '))}
                          </p>`
                        : ''
                    }
                  </section>`
                : ''
            }

            ${
              isApproved
                ? `
                  <section class="portal-receipt-card" id="portal-receipt-card">
                    <div class="portal-receipt-banner">
                      <div>
                        <span class="badge badge-emerald">APPROVED &amp; CRYPTOGRAPHICALLY VERIFIED</span>
                        <h2 class="portal-receipt-title" style="margin-top: 8px;">Digital Approval Receipt</h2>
                      </div>
                      <button type="button" class="btn btn-secondary btn-sm no-print" id="portal-print-receipt-btn">Print Receipt</button>
                    </div>
                    <div class="portal-receipt-grid">
                      <div>
                        <div class="co-impact-label">Authorized Signer</div>
                        <div style="font-weight: 600;">${escapeHtml(signerName || 'Client Representative')}${co.signerTitle ? ` · ${escapeHtml(co.signerTitle)}` : ''}</div>
                      </div>
                      <div>
                        <div class="co-impact-label">Verification Timestamp</div>
                        <div class="font-mono">${escapeHtml(formatDateTime(decidedAt))}</div>
                      </div>
                      <div>
                        <div class="co-impact-label">Change Order Code</div>
                        <div class="font-mono">${escapeHtml(co.code || 'CO')}</div>
                      </div>
                      <div>
                        <div class="co-impact-label">Approved Revised Total</div>
                        <div class="font-mono" style="color: var(--brand); font-weight: 600;">${escapeHtml(formatCurrency(revisedTotal, currency))}</div>
                      </div>
                    </div>
                    ${comment ? `<div style="font-size: 13.5px; color: var(--ink-secondary);"><strong>Signer Note:</strong> “${escapeHtml(comment)}”</div>` : ''}
                    ${
                      co.approvalHash
                        ? `<div>
                            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px;">
                              <span class="co-impact-label">SHA-256 Verification Hash</span>
                              <button type="button" class="btn btn-ghost btn-xs no-print" id="portal-copy-hash-btn">Copy Hash</button>
                            </div>
                            <div class="hash-pill" id="portal-approval-hash">${escapeHtml(co.approvalHash)}</div>
                          </div>`
                        : ''
                    }
                  </section>
                `
                : isDeclined
                  ? `
                    <section class="stone-well" style="padding: 20px; border-color: var(--crimson-border); background: var(--crimson-soft);">
                      <strong style="color: var(--crimson);">Change Order Declined</strong>
                      <p style="font-size: 13.5px; color: var(--ink-secondary); margin-top: 6px;">
                        Recorded by ${escapeHtml(signerName || 'Client')} on ${escapeHtml(formatDateTime(decidedAt))}. Original SOW scope and timeline remain unchanged.
                      </p>
                      ${comment ? `<p style="font-size: 13px; color: var(--ink-secondary); margin-top: 6px;">Note: “${escapeHtml(comment)}”</p>` : ''}
                    </section>
                  `
                  : `
                    <section class="portal-signoff-box no-print" id="portal-signoff-box">
                      <div>
                        <h2 class="section-card-title" style="font-size: 17px;">Digital Sign-Off &amp; Authorization</h2>
                        <p class="text-muted" style="font-size: 13.5px; margin-top: 4px;">
                          By approving below, you authorize the change scope, fee adjustment, and timeline shift documented above. A tamper-evident SHA-256 verification receipt will be issued immediately.
                        </p>
                      </div>

                      <div id="portal-form-error" class="form-error" style="display:none;"></div>

                      <div class="form-grid-2">
                        <div class="field">
                          <label class="field-label" for="portal-signer-name">Signer Full Name</label>
                          <input type="text" id="portal-signer-name" class="input" value="${escapeHtml(project.clientName || '')}" placeholder="e.g. Maya Lin" required />
                        </div>
                        <div class="field">
                          <label class="field-label" for="portal-signer-email">Signer Work Email</label>
                          <input type="email" id="portal-signer-email" class="input" value="${escapeHtml(project.clientEmail || '')}" placeholder="e.g. maya@meridianfintech.co" required />
                        </div>
                      </div>

                      <div class="field">
                        <label class="field-label" for="portal-signer-comment">Optional Note or Approval Comment</label>
                        <textarea id="portal-signer-comment" class="textarea" rows="3" style="min-height: 76px;" placeholder="Optional PO reference, scheduling note, or feedback…"></textarea>
                      </div>

                      <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; padding-top: 4px;">
                        <button type="button" class="btn btn-primary btn-lg" id="portal-approve-btn">Approve &amp; Sign Change Order</button>
                        <button type="button" class="btn btn-danger btn-sm" id="portal-decline-btn">Decline Change Order</button>
                      </div>
                    </section>
                  `
            }
          </article>
        </main>
      </div>
    `;

    bindPortalEvents();
  }

  function bindPortalEvents() {
    document.getElementById('portal-print-top-btn')?.addEventListener('click', () => window.print());
    document.getElementById('portal-print-receipt-btn')?.addEventListener('click', () => window.print());
    document.getElementById('portal-copy-hash-btn')?.addEventListener('click', () => {
      const hash = state.portalData?.changeOrder?.approvalHash || '';
      if (hash) copyToClipboard(hash, 'SHA-256 verification hash copied');
    });

    const submitDecision = async (decision) => {
      const signerName = (document.getElementById('portal-signer-name')?.value || '').trim();
      const signerEmail = (document.getElementById('portal-signer-email')?.value || '').trim();
      const comment = (document.getElementById('portal-signer-comment')?.value || '').trim();
      const errBox = document.getElementById('portal-form-error');

      if (!signerName || !signerEmail) {
        if (errBox) {
          errBox.textContent = 'Please enter both your full name and work email to execute digital sign-off.';
          errBox.style.display = 'block';
        }
        return;
      }
      if (errBox) errBox.style.display = 'none';

      const btns = ['portal-approve-btn', 'portal-decline-btn']
        .map((id) => document.getElementById(id))
        .filter(Boolean);
      btns.forEach((b) => (b.disabled = true));

      try {
        const res = await api(`/api/portal/${encodeURIComponent(state.portalToken)}/respond`, {
          method: 'POST',
          body: { decision, signerName, signerEmail, comment },
        });
        state.portalData.changeOrder = {
          ...state.portalData.changeOrder,
          ...(res.changeOrder || {}),
          approvalHash: res.approvalHash || res.changeOrder?.approvalHash,
        };
        renderPortal();
        showToast(
          decision === 'approved'
            ? 'Change Order approved and SHA-256 receipt issued!'
            : 'Change Order decision recorded.',
          'emerald'
        );
      } catch (err) {
        if (errBox) {
          errBox.textContent = err.message || 'Unable to submit decision.';
          errBox.style.display = 'block';
        }
        btns.forEach((b) => (b.disabled = false));
      }
    };

    document.getElementById('portal-approve-btn')?.addEventListener('click', () => submitDecision('approved'));
    document.getElementById('portal-decline-btn')?.addEventListener('click', () => submitDecision('declined'));
  }

  // --------------------------------------------------------------------------
  // MODALS: Auth, New Engagement, Log Change Order, Gmail Draft Composer, Delete
  // --------------------------------------------------------------------------
  function openModal(html, { large = false } = {}) {
    modalRoot.innerHTML = `
      <div class="modal-dialog ${large ? 'modal-lg' : ''}" role="dialog" aria-modal="true">
        ${html}
      </div>
    `;
    modalRoot.classList.add('is-open');
    modalRoot.setAttribute('aria-hidden', 'false');

    modalRoot.onclick = (e) => {
      if (e.target === modalRoot) closeModal();
    };
    modalRoot.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', closeModal);
    });
  }

  function closeModal() {
    modalRoot.classList.remove('is-open');
    modalRoot.setAttribute('aria-hidden', 'true');
    modalRoot.innerHTML = '';
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modalRoot.classList.contains('is-open')) {
      closeModal();
    }
  });

  function openAuthModal(initialTab = 'login') {
    let activeTab = initialTab;

    const renderBody = () => {
      openModal(`
        <div class="modal-header">
          <div>
            <h2 class="modal-title">${activeTab === 'login' ? 'Sign in to ScopeLock' : 'Create Studio Account'}</h2>
            <p class="text-muted" style="font-size: 13.5px; margin-top: 4px;">Audit Statements of Work and protect fixed-fee margins.</p>
          </div>
          <button type="button" class="modal-close" data-close-modal aria-label="Close">×</button>
        </div>
        <div class="modal-body">
          <div class="auth-tabs">
            <button type="button" class="auth-tab ${activeTab === 'login' ? 'is-active' : ''}" id="auth-tab-login">Sign In</button>
            <button type="button" class="auth-tab ${activeTab === 'register' ? 'is-active' : ''}" id="auth-tab-register">Create Account</button>
          </div>

          <div id="auth-modal-error" class="form-error" style="display:none;"></div>

          ${
            activeTab === 'login'
              ? `
                <form id="auth-login-form" style="display:flex; flex-direction:column; gap:14px;">
                  <div class="field">
                    <label class="field-label" for="auth-login-email">Work Email</label>
                    <input type="email" id="auth-login-email" class="input" placeholder="you@studio.com" required />
                  </div>
                  <div class="field">
                    <label class="field-label" for="auth-login-password">Password</label>
                    <input type="password" id="auth-login-password" class="input" placeholder="Enter your password" required />
                  </div>
                  <button type="submit" class="btn btn-primary btn-block" id="auth-login-submit">Sign In</button>
                </form>
              `
              : `
                <form id="auth-register-form" style="display:flex; flex-direction:column; gap:14px;">
                  <div class="form-grid-2">
                    <div class="field">
                      <label class="field-label" for="auth-reg-name">Full Name</label>
                      <input type="text" id="auth-reg-name" class="input" placeholder="Alex Mercer" required />
                    </div>
                    <div class="field">
                      <label class="field-label" for="auth-reg-agency">Studio / Agency Name</label>
                      <input type="text" id="auth-reg-agency" class="input" placeholder="Meridian Design Studio" required />
                    </div>
                  </div>
                  <div class="form-grid-2">
                    <div class="field">
                      <label class="field-label" for="auth-reg-email">Work Email</label>
                      <input type="email" id="auth-reg-email" class="input" placeholder="alex@meridian.studio" required />
                    </div>
                    <div class="field">
                      <label class="field-label" for="auth-reg-rate">Default Hourly Rate ($)</label>
                      <input type="number" id="auth-reg-rate" class="input font-mono" value="185" min="25" max="2000" required />
                    </div>
                  </div>
                  <div class="field">
                    <label class="field-label" for="auth-reg-password">Password</label>
                    <input type="password" id="auth-reg-password" class="input" placeholder="Minimum 6 characters" minlength="6" required />
                  </div>
                  <button type="submit" class="btn btn-primary btn-block" id="auth-reg-submit">Create Studio Workspace</button>
                </form>
              `
          }

          <div style="border-top: 1px solid var(--border-hairline); padding-top: 14px; display:flex; flex-direction:column; gap:8px;">
            <span class="font-mono text-tertiary" style="font-size: 11px; text-align:center;">OR EXPLORE WITH SEEDED DATA</span>
            <button type="button" class="btn btn-secondary btn-block" id="auth-demo-btn">
              One-Click Demo: Northstar Product Studio
            </button>
          </div>
        </div>
      `);

      document.getElementById('auth-tab-login')?.addEventListener('click', () => {
        activeTab = 'login';
        renderBody();
      });
      document.getElementById('auth-tab-register')?.addEventListener('click', () => {
        activeTab = 'register';
        renderBody();
      });
      document.getElementById('auth-demo-btn')?.addEventListener('click', handleDemoLogin);

      const showErr = (msg) => {
        const box = document.getElementById('auth-modal-error');
        if (box) {
          box.textContent = msg;
          box.style.display = 'block';
        }
      };

      document.getElementById('auth-login-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const res = await api('/api/auth/login', {
            method: 'POST',
            body: {
              email: document.getElementById('auth-login-email').value.trim(),
              password: document.getElementById('auth-login-password').value,
            },
          });
          state.user = res.user;
          closeModal();
          await enterWorkspace('overview');
          showToast(`Welcome back, ${state.user.name || 'Studio Lead'}`, 'emerald');
        } catch (err) {
          showErr(err.message || 'Invalid email or password.');
        }
      });

      document.getElementById('auth-register-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const res = await api('/api/auth/register', {
            method: 'POST',
            body: {
              name: document.getElementById('auth-reg-name').value.trim(),
              agencyName: document.getElementById('auth-reg-agency').value.trim(),
              email: document.getElementById('auth-reg-email').value.trim(),
              hourlyRate: Number(document.getElementById('auth-reg-rate').value || 175),
              password: document.getElementById('auth-reg-password').value,
            },
          });
          state.user = res.user;
          closeModal();
          await enterWorkspace('overview');
          showToast('Studio workspace created!', 'emerald');
        } catch (err) {
          showErr(err.message || 'Registration failed.');
        }
      });
    };

    renderBody();
  }

  function openNewProjectModal(prefill = {}) {
    const defaultRate = Number(state.user?.hourlyRate || 165);
    const today = new Date().toISOString().slice(0, 10);
    const endDefault = new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10);

    openModal(
      `
      <div class="modal-header">
        <div>
          <h2 class="modal-title">New Client Engagement</h2>
          <p class="text-muted" style="font-size: 13.5px; margin-top: 4px;">Define deliverables, explicit exclusions, revision caps, and SOW clauses.</p>
        </div>
        <button type="button" class="modal-close" data-close-modal aria-label="Close">×</button>
      </div>
      <form id="new-project-form">
        <div class="modal-body">
          <div id="new-proj-error" class="form-error" style="display:none;"></div>

          <div class="field">
            <label class="field-label" for="np-title">Engagement Title</label>
            <input type="text" id="np-title" class="input" placeholder="e.g. Series A Web Platform & Design System" required />
          </div>

          <div class="form-grid-2">
            <div class="field">
              <label class="field-label" for="np-client-name">Client Contact Name</label>
              <input type="text" id="np-client-name" class="input" placeholder="e.g. Elena Rostova" required />
            </div>
            <div class="field">
              <label class="field-label" for="np-client-email">Client Stakeholder Email</label>
              <input type="email" id="np-client-email" class="input" placeholder="e.g. elena@vanguardlabs.io" required />
            </div>
          </div>

          <div class="form-grid-3">
            <div class="field">
              <label class="field-label" for="np-base-fee">Base Fee ($)</label>
              <input type="number" id="np-base-fee" class="input font-mono" value="28000" min="100" required />
            </div>
            <div class="field">
              <label class="field-label" for="np-hourly-rate">Change-Order Rate ($/hr)</label>
              <input type="number" id="np-hourly-rate" class="input font-mono" value="${escapeHtml(defaultRate)}" min="25" required />
            </div>
            <div class="field">
              <label class="field-label" for="np-budget-hours">Budgeted Hours</label>
              <input type="number" id="np-budget-hours" class="input font-mono" value="140" min="1" required />
            </div>
          </div>

          <div class="form-grid-3">
            <div class="field">
              <label class="field-label" for="np-rev-cap">Revision Cap (rounds)</label>
              <input type="number" id="np-rev-cap" class="input font-mono" value="2" min="0" max="15" required />
            </div>
            <div class="field">
              <label class="field-label" for="np-start-date">Start Date</label>
              <input type="date" id="np-start-date" class="input font-mono" value="${today}" />
            </div>
            <div class="field">
              <label class="field-label" for="np-end-date">Target End Date</label>
              <input type="date" id="np-end-date" class="input font-mono" value="${endDefault}" />
            </div>
          </div>

          <div class="field">
            <label class="field-label" for="np-sow">Statement of Work Text</label>
            <textarea id="np-sow" class="textarea textarea-mono" rows="6" required placeholder="Paste or draft the Statement of Work clauses...">${escapeHtml(
              prefill.sowText ||
                'Studio will design and build the enumerated deliverables across 2 consolidated revision rounds per milestone. Payment Schedule: 50% deposit upon signing, 25% at midpoint milestone, 25% Net 15 upon acceptance. Out-of-scope requests require a signed Change Order billed at the studio hourly rate.'
            )}</textarea>
          </div>

          <div class="form-grid-2">
            <div class="field">
              <label class="field-label" for="np-deliverables">Deliverables <span class="field-hint">one per line</span></label>
              <textarea id="np-deliverables" class="textarea" rows="4" style="min-height:96px;" placeholder="Design System Foundations&#10;5 Core Marketing Templates&#10;CMS Integration &amp; QA"></textarea>
            </div>
            <div class="field">
              <label class="field-label" for="np-exclusions">Out-of-Scope Exclusions <span class="field-hint">one per line</span></label>
              <textarea id="np-exclusions" class="textarea" rows="4" style="min-height:96px;" placeholder="Original copywriting &amp; SEO audits&#10;Custom backend ERP integrations&#10;Post-launch feature additions"></textarea>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary" id="np-submit-btn">Create Engagement</button>
        </div>
      </form>
      `,
      { large: true }
    );

    document.getElementById('new-project-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = document.getElementById('np-submit-btn');
      submitBtn.disabled = true;

      const deliverablesRaw = document.getElementById('np-deliverables').value.split('\n').map((s) => s.trim()).filter(Boolean);
      const exclusionsRaw = document.getElementById('np-exclusions').value.split('\n').map((s) => s.trim()).filter(Boolean);
      const baseFee = Number(document.getElementById('np-base-fee').value || 0);
      const endDate = document.getElementById('np-end-date').value;

      const deliverables = deliverablesRaw.map((line) => ({
        title: line,
        description: 'Verified against signed SOW specification',
        status: 'pending',
      }));

      const milestones = [
        { title: 'Kickoff Deposit (50%)', percentage: 50, amount: Math.round(baseFee * 0.5), dueDate: document.getElementById('np-start-date').value, status: 'paid' },
        { title: 'Midpoint Milestone (25%)', percentage: 25, amount: Math.round(baseFee * 0.25), dueDate: endDate, status: 'upcoming' },
        { title: 'Final Acceptance (25%)', percentage: 25, amount: baseFee - Math.round(baseFee * 0.75), dueDate: endDate, status: 'upcoming' },
      ];

      try {
        const res = await api('/api/projects', {
          method: 'POST',
          body: {
            title: document.getElementById('np-title').value.trim(),
            clientName: document.getElementById('np-client-name').value.trim(),
            clientEmail: document.getElementById('np-client-email').value.trim(),
            sowText: document.getElementById('np-sow').value.trim(),
            baseFee,
            hourlyRate: Number(document.getElementById('np-hourly-rate').value || defaultRate),
            budgetedHours: Number(document.getElementById('np-budget-hours').value || 100),
            revisionCap: Number(document.getElementById('np-rev-cap').value || 2),
            startDate: document.getElementById('np-start-date').value,
            targetEndDate: endDate,
            endDate,
            deliverables,
            exclusions: exclusionsRaw,
            milestones,
          },
        });
        closeModal();
        await refreshDashboard();
        await openProjectDetail(res.project.id, 'sow');
        showToast(`Created engagement "${res.project.title}"`, 'emerald');
      } catch (err) {
        const box = document.getElementById('new-proj-error');
        if (box) {
          box.textContent = err.message || 'Could not create engagement.';
          box.style.display = 'block';
        }
        submitBtn.disabled = false;
      }
    });
  }

  function openNewChangeOrderModal(project, allowProjectSelect = false) {
    let selectedProj = project;
    const rate = Number(selectedProj?.hourlyRate || state.user?.hourlyRate || 165);

    openModal(`
      <div class="modal-header">
        <div>
          <h2 class="modal-title">Log Change Order</h2>
          <p class="text-muted" style="font-size: 13.5px; margin-top: 4px;">Document out-of-scope work and generate a shareable Client Approval Portal.</p>
        </div>
        <button type="button" class="modal-close" data-close-modal aria-label="Close">×</button>
      </div>
      <form id="new-co-form">
        <div class="modal-body">
          <div id="new-co-error" class="form-error" style="display:none;"></div>

          ${
            allowProjectSelect
              ? `<div class="field">
                  <label class="field-label" for="co-project-select">Engagement</label>
                  <select id="co-project-select" class="select">
                    ${state.projects
                      .map(
                        (p) =>
                          `<option value="${escapeHtml(p.id)}" ${String(p.id) === String(selectedProj?.id) ? 'selected' : ''}>${escapeHtml(p.title)} (${escapeHtml(p.clientName)})</option>`
                      )
                      .join('')}
                  </select>
                </div>`
              : `<div class="stone-well" style="padding: 10px 14px; font-size: 13.5px;">
                  <strong>${escapeHtml(selectedProj.title)}</strong> · ${escapeHtml(selectedProj.clientName)}
                  <span class="font-mono text-tertiary" style="margin-left: 8px;">Rate $${rate}/hr</span>
                </div>`
          }

          <div class="field">
            <label class="field-label" for="co-title">Change Order Title</label>
            <input type="text" id="co-title" class="input" placeholder="e.g. Custom HubSpot CRM Lead Sync & Webhook" required />
          </div>

          <div class="field">
            <label class="field-label" for="co-description">Detailed Change Description</label>
            <textarea id="co-description" class="textarea" rows="3" style="min-height:84px;" placeholder="Specify exact deliverables, endpoints, or templates added in this change order." required></textarea>
          </div>

          <div class="field">
            <label class="field-label" for="co-rationale">Scope Boundary Rationale</label>
            <input type="text" id="co-rationale" class="input" placeholder="e.g. Third-party CRM integrations were explicitly excluded in the original SOW." />
          </div>

          <div class="form-grid-3">
            <div class="field">
              <label class="field-label" for="co-hours">Hours Delta</label>
              <input type="number" step="0.5" min="0" id="co-hours" class="input font-mono" value="16" required />
            </div>
            <div class="field">
              <label class="field-label" for="co-cost">Cost Delta ($)</label>
              <input type="number" step="1" min="0" id="co-cost" class="input font-mono" value="${Math.round(16 * rate)}" required />
            </div>
            <div class="field">
              <label class="field-label" for="co-days">Timeline Shift (days)</label>
              <input type="number" min="0" id="co-days" class="input font-mono" value="4" required />
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary" id="co-submit-btn">Create Change Order</button>
        </div>
      </form>
    `);

    const hoursInput = document.getElementById('co-hours');
    const costInput = document.getElementById('co-cost');
    let costManuallyEdited = false;

    costInput?.addEventListener('input', () => {
      costManuallyEdited = true;
    });
    hoursInput?.addEventListener('input', () => {
      if (!costManuallyEdited) {
        const currentRate = Number(selectedProj?.hourlyRate || rate);
        costInput.value = Math.round(Number(hoursInput.value || 0) * currentRate);
      }
    });
    document.getElementById('co-project-select')?.addEventListener('change', (e) => {
      selectedProj = state.projects.find((p) => String(p.id) === String(e.target.value)) || selectedProj;
    });

    document.getElementById('new-co-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('co-submit-btn');
      btn.disabled = true;

      const impactHours = Number(document.getElementById('co-hours').value || 0);
      const impactFee = Number(document.getElementById('co-cost').value || 0);
      const impactDays = Number(document.getElementById('co-days').value || 0);

      try {
        await api(`/api/projects/${encodeURIComponent(selectedProj.id)}/change-orders`, {
          method: 'POST',
          body: {
            title: document.getElementById('co-title').value.trim(),
            description: document.getElementById('co-description').value.trim(),
            rationale: document.getElementById('co-rationale').value.trim(),
            impactHours,
            impactFee,
            impactDays,
            hoursDelta: impactHours,
            costDelta: impactFee,
            daysDelta: impactDays,
          },
        });
        closeModal();
        await refreshDashboard();
        await openProjectDetail(selectedProj.id, 'change-orders');
        showToast('Change Order created — Client Approval Portal is live!', 'emerald');
      } catch (err) {
        const box = document.getElementById('new-co-error');
        if (box) {
          box.textContent = err.message || 'Failed to log change order.';
          box.style.display = 'block';
        }
        btn.disabled = false;
      }
    });
  }

  function openGmailDraftModalForProject(project) {
    const currency = state.user?.currency || 'USD';
    const agency = state.user?.agencyName || 'Northstar Product Studio';
    const score = getProjectScore(project, state.currentProjectAnalysis);
    const exclusions = normalizeExclusions(project.exclusions);
    const deliverables = normalizeDeliverables(project.deliverables);

    const subject = `Statement of Work Summary & Scope Confirmation — ${project.title}`;
    const bodyMarkdown = `Hi ${project.clientName || 'there'},

Here is the finalized Statement of Work summary for **${project.title}** ahead of kickoff.

### Commercial & Scope Summary
- **Base Contract Fee:** ${formatCurrency(project.baseFee, currency)}
- **Budgeted Hours:** ${formatNumber(project.budgetedHours || 0)} hours
- **Included Revisions:** Up to ${project.revisionCap ?? 2} consolidated rounds per milestone
- **Scope Clarity Audit Score:** ${score}/100

${
  deliverables.length > 0
    ? `### Included Deliverables\n${deliverables.map((d) => `- ${d.title}`).join('\n')}\n`
    : ''
}${
      exclusions.length > 0
        ? `### Explicit Out-of-Scope Boundaries\n${exclusions.map((ex) => `- ${ex}`).join('\n')}\n`
        : ''
    }Any additional requests outside the items listed above will be documented transparently through a ScopeLock Change Order prior to work beginning.

Best regards,  
${state.user?.name || agency}  
${agency}`;

    openGmailDraftComposerModal({
      to: project.clientEmail || '',
      subject,
      bodyMarkdown,
      projectId: project.id,
      kind: 'sow_summary',
    });
  }

  function openGmailDraftModalForChangeOrder(co, project) {
    const currency = state.user?.currency || 'USD';
    const agency = state.user?.agencyName || 'Northstar Product Studio';
    const portalUrl = getFullPortalUrl(co, project);
    const code = co.code || 'Change Order';

    const subject = `Approval Request: ${code} — ${co.title} (${project?.title || 'Engagement'})`;
    const bodyMarkdown = `Hi ${co.requestedBy || project?.clientName || 'there'},

Following up on your recent request for **${project?.title || 'our engagement'}**, we have prepared **${code}: ${co.title}** for your review and digital sign-off.

### Change Order Impact
- **Scope Addition:** ${co.description || co.title}
- **Fee Adjustment:** ${formatCurrency(getCoFee(co), currency, { signed: true })}
- **Effort Estimate:** +${formatNumber(getCoHours(co))} hours
- **Timeline Shift:** +${formatNumber(getCoDays(co))} business days
${co.rationale ? `- **Boundary Reference:** ${co.rationale}\n` : ''}
### Review & Approve Online
You can review the side-by-side contract totals and sign digitally with an instant SHA-256 verification receipt here:

${portalUrl || '(Client Portal URL)'}

Once approved, we will immediately slot this work into the sprint schedule.

Best regards,  
${state.user?.name || agency}  
${agency}`;

    openGmailDraftComposerModal({
      to: project?.clientEmail || '',
      subject,
      bodyMarkdown,
      projectId: project?.id,
      changeOrderId: co.id,
      kind: 'change_order_approval',
    });
  }

  function openGmailDraftComposerModal({ to, subject, bodyMarkdown, projectId, changeOrderId, kind }) {
    openModal(
      `
      <div class="modal-header">
        <div>
          <h2 class="modal-title">Create Gmail Draft</h2>
          <p class="text-muted" style="font-size: 13.5px; margin-top: 4px;">Compose a polished client email saved directly to your Gmail Drafts.</p>
        </div>
        <button type="button" class="modal-close" data-close-modal aria-label="Close">×</button>
      </div>
      <form id="gmail-draft-form">
        <div class="modal-body">
          <div class="draft-banner">
            <strong>Draft-Only Safety Mode:</strong> ScopeLock never auto-sends emails to clients. Submitting creates a draft inside Gmail so you can review and send manually.
          </div>

          <div id="gmail-draft-error" class="form-error" style="display:none;"></div>
          <div id="gmail-draft-success" style="display:none;"></div>

          <div class="field">
            <label class="field-label" for="gmail-draft-to">Recipient Email (To)</label>
            <input type="email" id="gmail-draft-to" class="input" value="${escapeHtml(to)}" placeholder="client@company.com" required />
          </div>

          <div class="field">
            <label class="field-label" for="gmail-draft-subject">Subject Line</label>
            <input type="text" id="gmail-draft-subject" class="input" value="${escapeHtml(subject)}" required />
          </div>

          <div class="field">
            <label class="field-label" for="gmail-draft-body">Email Body (Markdown)</label>
            <textarea id="gmail-draft-body" class="textarea textarea-mono" rows="12" required>${escapeHtml(bodyMarkdown)}</textarea>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close-modal>Close</button>
          <button type="submit" class="btn btn-primary" id="gmail-draft-submit">Save to Gmail Drafts</button>
        </div>
      </form>
      `,
      { large: true }
    );

    document.getElementById('gmail-draft-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = document.getElementById('gmail-draft-submit');
      const errBox = document.getElementById('gmail-draft-error');
      const okBox = document.getElementById('gmail-draft-success');
      if (errBox) errBox.style.display = 'none';
      if (okBox) okBox.style.display = 'none';

      submitBtn.disabled = true;
      submitBtn.textContent = 'Saving Draft…';

      try {
        const res = await api('/api/integrations/gmail/draft', {
          method: 'POST',
          body: {
            to: document.getElementById('gmail-draft-to').value.trim(),
            subject: document.getElementById('gmail-draft-subject').value.trim(),
            bodyMarkdown: document.getElementById('gmail-draft-body').value,
            projectId,
            changeOrderId,
            kind,
          },
        });

        if (okBox) {
          const heading =
            res.mode === 'draft_only_cloud' ? 'Draft Prepared for Gmail Web' : 'Gmail Draft Saved Successfully';
          okBox.innerHTML = `
            <div class="receipt-box">
              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                <strong style="color: var(--brand);">${escapeHtml(heading)}</strong>
                <span class="badge badge-emerald font-mono">${escapeHtml(res.mode || 'draft_only')}</span>
              </div>
              <div>Recipient: <strong>${escapeHtml(res.recipient || '')}</strong> · Subject: ${escapeHtml(res.subject || '')}</div>
              ${
                res.cliOutput
                  ? `<div class="receipt-hash" style="margin-top:4px;">${escapeHtml(res.cliOutput)}</div>`
                  : ''
              }
              ${
                res.gmailComposeUrl
                  ? `<div style="margin-top:10px;"><a class="btn btn-primary btn-sm" href="${escapeHtml(res.gmailComposeUrl)}" target="_blank" rel="noopener noreferrer">Open Pre-Filled Draft in Gmail ↗</a></div>`
                  : ''
              }
            </div>
          `;
          okBox.style.display = 'block';
        }
        submitBtn.textContent =
          res.mode === 'draft_only_cloud' ? 'Prepared for Gmail Web ✓' : 'Saved to Gmail Drafts ✓';
        showToast(
          res.mode === 'draft_only_cloud'
            ? 'Pre-filled Gmail draft link ready'
            : 'Gmail draft created (draft-only mode)',
          'emerald'
        );
        if (state.wsView === 'project-detail' && state.currentProject) {
          refreshDashboard().catch(() => {});
        }
      } catch (err) {
        if (errBox) {
          errBox.textContent = err.message || 'Could not save Gmail draft.';
          errBox.style.display = 'block';
        }
        submitBtn.disabled = false;
        submitBtn.textContent = 'Save to Gmail Drafts';
      }
    });
  }

  function openDeleteConfirmModal(project) {
    openModal(`
      <div class="modal-header">
        <div>
          <h2 class="modal-title">Delete Engagement?</h2>
          <p class="text-muted" style="font-size: 13.5px; margin-top: 4px;">This permanently removes the SOW, change orders, and audit log.</p>
        </div>
        <button type="button" class="modal-close" data-close-modal aria-label="Close">×</button>
      </div>
      <div class="modal-body">
        <p>Are you sure you want to delete <strong>${escapeHtml(project.title)}</strong> (${escapeHtml(project.clientName)})?</p>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
        <button type="button" class="btn btn-danger" id="confirm-delete-project-btn">Delete Permanently</button>
      </div>
    `);

    document.getElementById('confirm-delete-project-btn')?.addEventListener('click', async () => {
      try {
        await api(`/api/projects/${encodeURIComponent(project.id)}`, { method: 'DELETE' });
        closeModal();
        state.currentProject = null;
        await refreshDashboard();
        state.wsView = 'projects';
        renderWorkspace();
        showToast(`Deleted "${project.title}"`);
      } catch (err) {
        showToast(err.message || 'Delete failed', 'error');
      }
    });
  }

  // --------------------------------------------------------------------------
  // Bootstrap Application Routing
  // --------------------------------------------------------------------------
  async function boot() {
    const pathname = window.location.pathname || '/';

    if (pathname.startsWith('/portal/')) {
      const token = decodeURIComponent(pathname.slice('/portal/'.length).replace(/\/+$/, ''));
      await loadPortal(token);
      return;
    }

    try {
      const res = await api('/api/auth/session');
      if (res && res.authenticated && res.user) {
        state.user = res.user;
        await enterWorkspace('overview');
        return;
      }
    } catch {
      // Fall back to marketing landing + live auditor
    }

    state.mode = 'landing';
    renderLanding();
    runLandingAnalysis();
  }

  window.addEventListener('popstate', () => {
    boot();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();

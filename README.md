# ScopeLock

**ScopeLock** is a zero-dependency Node.js 22 B2B SaaS platform for freelancers, software studios, and boutique agencies that eliminates unbilled scope creep through deterministic SOW risk auditing, structured change-order workflows, cryptographically verified Client Approval Portals, and strictly draft-only Gmail integration.

---

## Architecture

ScopeLock runs on standard Node.js 22 (`node:http`, `node:sqlite`, `node:crypto`) with zero third-party runtime dependencies:

```text
scopelock/
├── server/
│   ├── server.js          # HTTP REST API, Bearer/session auth, static UI & portal routing
│   ├── analyzer.js        # 19-rule deterministic SOW Clarity Engine & Auto-Hardener
│   ├── db.js              # Embedded SQLite ledger, demo seeding & SHA-256 approval digests
│   └── gmail-bridge.js    # Strictly draft-only Gmail CLI bridge (`gmail mutate create-draft`)
├── public/                # Agency dashboard, SOW Grader, project workspace & Client Portal UI
├── cli/
│   └── scopelock.mjs      # Zero-dependency Node.js 22 operator CLI
├── test/
│   └── api.test.js        # End-to-end API & workflow tests (`node --test`)
└── .agents/skills/
    └── scopelock-ops/     # Antigravity workspace skill for agent-assisted ScopeLock ops
```

### Core Components
1. **Deterministic Clarity Engine (`server/analyzer.js`):** Evaluates SOW text against 19 lexical and structural risk rules across 4 categories (**Ambiguity**, **Boundaries**, **Commercial**, **Acceptance** — 25 points each, 0–100 total) and generates a contract-hardened rewrite with missing protective clauses appended.
2. **SQLite Ledger (`server/db.js`):** Stores users, sessions, projects, deliverables, exclusions, milestones, change orders, and immutable audit logs. Client approvals record a `SHA-256` cryptographic digest (`approvalHash`) binding change-order terms, signer identity, decision, and timestamp.
3. **Token-Gated Client Approval Portal (`/portal/:token`):** Zero-login public view where clients inspect cost/hours/timeline deltas and sign off on or decline change orders in seconds.
4. **Draft-Only Gmail Bridge (`server/gmail-bridge.js`):** Generates client approval emails exclusively as Gmail drafts (`gmail mutate create-draft`)—never auto-sent.

---

## Quickstart

**Requirements:** Node.js `>= 22.0.0`

```bash
# 1. Start the ScopeLock server (default http://localhost:3456)
npm start

# Optional: auto-reload during development
npm run dev

# 2. Run the automated test suite
npm test
```

### Seeded Demo Workspace
On first boot, ScopeLock seeds a demo studio workspace so you can explore the UI, API, and CLI immediately:

- **URL:** `http://localhost:3456`
- **Demo Email:** `founder@scopelock.io`
- **Demo Bearer API Key:** `sl_live_demo_northstar_2026`
- **Demo Client Portal Token:** `portal_meridian_co002_demo` (`/portal/portal_meridian_co002_demo`)

---

## Deploy to Vercel

Deploy directly from GitHub with one click:

- **One-Click Import:** https://vercel.com/new/import?s=https://github.com/YAALA-RUKNUDDIN/Scopelock

### Serverless Runtime Notes
- **Routing & Handler (`vercel.json`, `api/index.js`):** Serves static UI from `public/`, rewrites `/portal/*` to `/index.html`, and forwards `/api/*` requests into the cached Node.js 22 handler (`createAppHandler`).
- **Ephemeral Demo Database:** When `VERCEL` or `AWS_LAMBDA_FUNCTION_NAME` is detected, `server/db.js` places the SQLite database in `os.tmpdir()` (`/tmp/scopelock.db`) and auto-seeds the Northstar Product Studio demo workspace on cold starts.
- **Cloud Gmail Fallback:** Because serverless containers do not have the local `gmail` CLI binary installed, `POST /api/integrations/gmail/draft` automatically switches to `draft_only_cloud` mode and returns a pre-filled Gmail Web Compose URL (`gmailComposeUrl`) for manual review and sending.

---

## REST API Overview

Protected endpoints accept either a session cookie/token or `Authorization: Bearer <SCOPELOCK_API_KEY>`.

| Method & Path | Auth | Description |
| :--- | :---: | :--- |
| `GET /api/health` | Public | Server health check |
| `POST /api/analyze` | Public | Run deterministic 19-rule SOW Clarity Audit & Auto-Hardener |
| `POST /api/auth/register` | Public | Create a new studio account |
| `POST /api/auth/login` | Public | Sign in and obtain a session token |
| `POST /api/auth/demo` | Public | Sign in directly to the seeded demo workspace |
| `POST /api/auth/logout` / `GET /api/auth/me` | Bearer | End session or inspect authenticated profile |
| `GET /api/dashboard` | Bearer | Aggregate studio metrics, protected revenue, pending COs, and audit logs |
| `GET /api/projects` | Bearer | List projects with clarity scores, burn status, and contract totals |
| `POST /api/projects` | Bearer | Create a new project with SOW baseline |
| `GET /api/projects/:id` | Bearer | Fetch project details, deliverables, exclusions, change orders, and audit log |
| `PUT` / `PATCH /api/projects/:id` | Bearer | Update project metadata or SOW baseline |
| `POST /api/projects/:id/hours` | Bearer | Log project hours and recalculate burn utilization |
| `GET /api/projects/:id/export` | Bearer | Export signed project & change-order audit pack |
| `POST /api/projects/:id/change-orders` | Bearer | Create a priced change order and generate a unique Client Portal URL |
| `PATCH /api/change-orders/:id` | Bearer | Update change-order details or status |
| `GET /api/portal/:token` | Public | Fetch public change-order approval details for the Client Portal |
| `POST /api/portal/:token/respond` | Public | Record a client approval or decline with SHA-256 verification digest |
| `POST /api/integrations/gmail/draft` | Bearer | Create a strictly draft-only Gmail approval email (`mode: "draft_only"`) |

---

## CLI Usage (`cli/scopelock.mjs`)

Configure via environment variables (defaults point to the local server and seeded demo API key):

```bash
export SCOPELOCK_URL="http://localhost:3456"
export SCOPELOCK_API_KEY="sl_live_demo_northstar_2026"
```

### Commands

```bash
# Audit an SOW file (add --harden to print rewritten contract text)
node cli/scopelock.mjs audit ./sow.md --harden

# Audit inline SOW text
node cli/scopelock.mjs audit --text "Full redesign with unlimited revisions and minor tweaks ASAP." --harden

# Print studio dashboard summary table
node cli/scopelock.mjs dashboard

# List projects with Clarity Scores & total contract values
node cli/scopelock.mjs projects

# Create a change order and print the shareable Client Approval Portal URL
node cli/scopelock.mjs change-order 1 \
  --title "HubSpot Webhook Sync" \
  --cost 2500 \
  --hours 15 \
  --days 3 \
  --by "Alex Rivera" \
  --desc "Bidirectional contact and deal sync beyond initial SOW."

# Generate a draft-only Gmail client approval email (never auto-sent)
node cli/scopelock.mjs draft-email 1 \
  --to "client@meridianlabs.io" \
  --subject "Change Order Approval Needed — Meridian Platform"
```

Append `--json` to any command for raw JSON output suitable for scripts and CI pipelines.

---

## Security & Safety Guarantees

- **Strictly Draft-Only Gmail Integration:** `server/gmail-bridge.js` only executes `gmail mutate create-draft`. ScopeLock never invokes `send` or transmits client emails automatically; a human operator must review and manually send every draft. Set `SCOPELOCK_GMAIL_DRY_RUN=1` to verify draft payloads in dry-run mode.
- **Cryptographic Approval Ledger:** Client portal approvals compute a deterministic `SHA-256` digest over the change-order payload, impact figures, signer identity, decision, and timestamp, paired with append-only `audit_logs` entries.
- **No LLM Hallucination on Contractual Risk:** SOW scoring and clause hardening are 100% deterministic, fast, and inspectable in `server/analyzer.js`.
- **Zero External Dependencies & Local Portability:** Powered solely by Node.js 22 built-ins and standard SQLite—no proprietary vendor lock-in.

---
name: scopelock-ops
description: >-
  Audit Statement of Work (SOW) documents for scope-creep risk, manage ScopeLock
  projects and structured change orders, inspect margin dashboards, and prepare
  strictly draft-only Gmail approval emails via cli/scopelock.mjs or the local
  ScopeLock REST API. Use whenever the user asks to audit an SOW, harden
  contract clauses, log or price out-of-scope work, generate a client approval
  portal link, or draft a client change-order email.
---

# ScopeLock Operations Skill (`scopelock-ops`)

Use this skill to operate the local **ScopeLock** platform safely and deterministically using the zero-dependency CLI ([`cli/scopelock.mjs`](../../../cli/scopelock.mjs)) or the local REST API.

> **Critical Safety Rule (Draft-Only Gmail):** Never send client emails directly. Always use `POST /api/integrations/gmail/draft` or `cli/scopelock.mjs draft-email`, which strictly invoke `gmail mutate create-draft` so a human reviews and manually sends every client communication.

---

## Configuration & Defaults

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `SCOPELOCK_URL` | `http://localhost:3456` | Local ScopeLock API base URL |
| `SCOPELOCK_API_KEY` | `sl_live_demo_northstar_2026` | Bearer token for authenticated endpoints |
| `SCOPELOCK_GMAIL_DRY_RUN` | *(unset)* | Set to `1` on the server to test Gmail draft generation without calling the Gmail CLI |

Verify the server is running before running operations:

```bash
curl -fsS "${SCOPELOCK_URL:-http://localhost:3456}/api/health"
```

If not running, start it from the repository root with `npm start` (or `node server/server.js`).

---

## Core Workflows

### 1. Audit & Harden an SOW Document

Run the 19-rule deterministic Clarity Engine across 4 categories (`ambiguity`, `boundaries`, `commercial`, `acceptance`; 25 pts each = 100 max):

```bash
# Audit an SOW file on disk
node cli/scopelock.mjs audit path/to/sow.md

# Audit inline text and print auto-hardened SOW clauses
node cli/scopelock.mjs audit --text "Unlimited revisions and minor tweaks ASAP, fee TBD." --harden

# Machine-readable JSON output
node cli/scopelock.mjs audit path/to/sow.md --harden --json
```

**REST Equivalent (`POST /api/analyze` — no auth required):**

```bash
curl -sS -X POST "${SCOPELOCK_URL:-http://localhost:3456}/api/analyze" \
  -H "Content-Type: application/json" \
  -d '{"text":"Full redesign with unlimited revisions and support as needed."}'
```

**Interpretation Guidelines:**
- **80–100 (Grade A/B, Low Risk):** Safe baseline; ready to lock into a project.
- **65–79 (Grade C, Moderate Risk):** Review medium/high findings and apply `--harden` suggestions.
- **0–64 (Grade D/F, High/Critical Risk):** Do not sign as-is; run `--harden`, resolve `TBD` placeholders, and add revision caps, exclusions, payment schedule, and sign-off window.

---

### 2. Inspect Agency Dashboard & Projects

```bash
# Executive metrics & active project summary
node cli/scopelock.mjs dashboard

# List all projects with Clarity Scores & contract values
node cli/scopelock.mjs projects

# JSON output for scripting
node cli/scopelock.mjs projects --json
```

**REST Equivalents (require `Authorization: Bearer <SCOPELOCK_API_KEY>`):**
- `GET /api/dashboard` — aggregate metrics, protected revenue, and active projects
- `GET /api/projects` — full project list
- `GET /api/projects/:id` — single project details, SOW baseline, and change orders

---

### 3. Create a Structured Change Order & Client Portal Link

Whenever a client requests out-of-scope work, log a priced change order to generate a token-gated, cryptographically verified **Client Approval Portal** URL:

```bash
node cli/scopelock.mjs change-order <projectId> \
  --title "Custom HubSpot CRM Webhook Sync" \
  --cost 2500 \
  --hours 15 \
  --days 3 \
  --by "Alex Rivera (Client VP Product)" \
  --desc "Add bidirectional webhook sync and retry queue beyond original SOW deliverables."
```

**Validation Step:** Confirm the command prints a `Change Order ID` and a shareable Client Approval Portal URL (`/portal/<token>`). Do not begin out-of-scope implementation until the client records approval in the portal.

---

### 4. Prepare a Strictly Draft-Only Client Approval Email

Generate a Gmail draft containing the project context and Client Approval Portal link for human review:

```bash
node cli/scopelock.mjs draft-email <projectId> \
  --to "client@example.com" \
  --subject "ScopeLock Change Order Approval Request"
```

**Safety Verification:**
- Confirm response includes `mode: "draft_only"` (never auto-sent).
- Tell the user the draft is ready in Gmail for their review and explicit manual send.
- Never invoke `gmail mutate send` or bypass `/api/integrations/gmail/draft`.

---

## Verification Checklist

After completing any ScopeLock operational workflow:
1. For SOW audits: confirm the Clarity Score (`0–100`) and all `high` severity findings are reported with concrete rewrites.
2. For change orders: verify both the cost/hours/days delta and the exact Client Approval Portal URL are returned.
3. For email workflows: confirm the Gmail operation ran in `draft_only` mode and explicitly remind the user to review and send the draft manually.

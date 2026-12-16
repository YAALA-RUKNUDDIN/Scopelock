/**
 * ScopeLock — Deterministic Scope Clarity Engine
 * Audits Statement of Work (SOW) text and engagement metadata against
 * 19 deterministic risk rules across 4 categories (ambiguity, boundaries,
 * commercial, acceptance) and generates a hardened, contract-ready SOW.
 */

const CATEGORY_MAX = 25;

/**
 * Phrase-based risk rules evaluated against the SOW text.
 * Each rule specifies its category, severity, score deduction, detection pattern,
 * explanation, and concrete contract-grade replacement text.
 */
const PHRASE_RULES = [
  // --- AMBIGUITY RULES ---
  {
    id: 'amb_unlimited_scope',
    category: 'ambiguity',
    severity: 'high',
    penalty: 9,
    pattern: /\bunlimited(?:\s+(?:revisions?|changes?|edits?|updates?|rounds?|modifications?|support))?\b/gi,
    title: 'Unbounded "unlimited" commitment',
    explanation:
      'Promising unlimited revisions, changes, or support eliminates delivery boundaries and exposes fixed-fee engagements to indefinite unpaid work.',
    suggestedRewrite: 'up to two (2) consolidated rounds of revisions per milestone',
    replaceFn: (match) =>
      /support/i.test(match)
        ? 'defined post-launch defect support (14 business days)'
        : 'up to two (2) consolidated rounds of revisions',
  },
  {
    id: 'amb_open_ended_etc',
    category: 'ambiguity',
    severity: 'medium',
    penalty: 5,
    pattern: /\b(?:etc\.?|and more|and so on|and similar|and the like)\b/gi,
    title: 'Open-ended list ("etc." / "and more")',
    explanation:
      'Trailing phrases like "etc." or "and more" invite clients to assume unlisted features are included in the original fee.',
    suggestedRewrite: 'as specifically enumerated in the Deliverables schedule',
    replaceFn: () => 'as specifically enumerated in the Deliverables schedule',
  },
  {
    id: 'amb_vague_quantifiers',
    category: 'ambiguity',
    severity: 'medium',
    penalty: 4,
    pattern: /\b(?:various|miscellaneous|misc\.?|assorted|numerous)\b/gi,
    title: 'Vague deliverable quantifier',
    explanation:
      'Imprecise quantifiers ("various", "misc.", "assorted") prevent verifiable deliverable counts and trigger disputes during QA.',
    suggestedRewrite: 'the explicitly enumerated',
    replaceFn: () => 'the explicitly enumerated',
  },
  {
    id: 'amb_as_needed',
    category: 'ambiguity',
    severity: 'high',
    penalty: 7,
    pattern: /\b(?:support as required|whatever is needed|whatever it takes|as needed|as required|when needed|as necessary)\b/gi,
    title: 'Open-ended effort clause ("as needed" / "as required")',
    explanation:
      'Phrases like "as needed" or "whatever is needed" create an uncapped labor obligation with no objective completion threshold.',
    suggestedRewrite: 'within the approved milestone scope and budgeted hours',
    replaceFn: () => 'within the approved milestone scope and budgeted hours',
  },
  {
    id: 'amb_minor_tweaks',
    category: 'ambiguity',
    severity: 'medium',
    penalty: 5,
    pattern: /\b(?:minor tweaks?|small adjustments?|quick fixes?|small tweaks?|little changes?|light edits?)\b/gi,
    title: 'Unquantified "minor tweaks" / "small adjustments"',
    explanation:
      'Subjective terms like "minor tweaks" are interpreted differently by agencies and clients, turning small requests into cumulative scope drift.',
    suggestedRewrite: 'documented change requests handled via the change-order process',
    replaceFn: () => 'documented change requests handled via the change-order process',
  },
  {
    id: 'amb_reasonable_revisions',
    category: 'ambiguity',
    severity: 'high',
    penalty: 7,
    pattern: /\b(?:reasonable revisions?|reasonable changes?|fair adjustments?|reasonable updates?)\b/gi,
    title: 'Subjective "reasonable revisions" language',
    explanation:
      '"Reasonable" has no enforceable numeric bound; always specify an exact revision round count and feedback consolidation rule.',
    suggestedRewrite: 'up to two (2) consolidated revision rounds per milestone',
    replaceFn: () => 'up to two (2) consolidated revision rounds per milestone',
  },
  {
    id: 'amb_tbd_placeholders',
    category: 'ambiguity',
    severity: 'high',
    penalty: 7,
    pattern: /\b(?:TBD|TBA|to be determined|to be decided|to be confirmed)\b/gi,
    title: 'Unresolved "TBD" scope placeholder',
    explanation:
      'Signing an SOW with "TBD" items locks in pricing before requirements are known, creating high risk of under-scoping.',
    suggestedRewrite: 'specified in a mutually signed milestone addendum prior to kickoff',
    replaceFn: () => 'specified in a mutually signed milestone addendum prior to kickoff',
  },
  {
    id: 'amb_asap_timeline',
    category: 'ambiguity',
    severity: 'medium',
    penalty: 4,
    pattern: /\b(?:ASAP|as soon as possible|urgently|immediately)\b/gi,
    title: 'Ambiguous urgency ("ASAP" / "immediately")',
    explanation:
      'Unanchored urgency terms create conflicting turnaround expectations and uncompensated rush work.',
    suggestedRewrite: 'according to the agreed milestone schedule (rush requests incur a 25% expedite fee)',
    replaceFn: () => 'according to the agreed milestone schedule',
  },
  {
    id: 'amb_best_effort',
    category: 'ambiguity',
    severity: 'medium',
    penalty: 5,
    pattern: /\b(?:best effort|best-effort|endeavor to)\b/gi,
    title: 'Imprecise "best effort" obligation',
    explanation:
      '"Best effort" carries ambiguous legal standards and blurs concrete delivery milestones.',
    suggestedRewrite: 'commercially reasonable delivery against the defined acceptance criteria',
    replaceFn: () => 'commercially reasonable delivery against the defined acceptance criteria',
  },

  // --- BOUNDARIES RULES ---
  {
    id: 'bnd_full_redesign_unqualified',
    category: 'boundaries',
    severity: 'high',
    penalty: 7,
    pattern: /\b(?:full redesign|complete overhaul|end-to-end(?!\s+(?:tests?|testing|qa|encryption))|turnkey solution|everything needed)\b/gi,
    guardNegative: /\b(?:full redesign|complete overhaul|end-to-end)\s+(?:of\s+the\s+\d+|covering\s+\d+|limited\s+to)/i,
    title: 'Unqualified broad scope ("full redesign" / "end-to-end")',
    explanation:
      'Broad umbrella descriptions without an explicit screen, module, or deliverable count invite unbounded interpretation.',
    suggestedRewrite: 'scoped delivery limited strictly to the enumerated modules and screens',
    replaceFn: () => 'scoped delivery limited strictly to the enumerated modules and screens',
  },
  {
    id: 'bnd_unbounded_support',
    category: 'boundaries',
    severity: 'medium',
    penalty: 5,
    pattern: /\b(?:ongoing support|post-launch support|maintenance included|lifetime support|free updates)\b/gi,
    guardNegative: /\b\d+[-\s]?(?:day|days|week|weeks|month|months)\s+(?:post-launch|defect|warranty|support)/i,
    title: 'Unbounded post-launch support or maintenance',
    explanation:
      'Including ongoing support or updates without a fixed warranty window turns a fixed project into an unpaid retainer.',
    suggestedRewrite: 'a 14-day post-launch defect warranty (new features billed separately)',
    replaceFn: () => 'a 14-day post-launch defect warranty (new features billed separately)',
  },

  // --- COMMERCIAL RULES ---
  {
    id: 'com_all_inclusive_fee',
    category: 'commercial',
    severity: 'medium',
    penalty: 6,
    pattern: /\b(?:all-inclusive|fixed price for all work|no extra charge|at no additional cost)\b/gi,
    title: 'All-inclusive fixed-fee exposure',
    explanation:
      'Blanket "all-inclusive" fee wording weakens your ability to bill change orders when client requirements expand.',
    suggestedRewrite: 'fixed fee strictly limited to the enumerated deliverables',
    replaceFn: () => 'fixed fee strictly limited to the enumerated deliverables',
  },

  // --- ACCEPTANCE RULES ---
  {
    id: 'acc_subjective_satisfaction',
    category: 'acceptance',
    severity: 'high',
    penalty: 8,
    pattern: /\b(?:until client is satisfied|until 100% happy|to client'?s complete satisfaction|until completely satisfied)\b/gi,
    title: 'Subjective satisfaction gate',
    explanation:
      'Tying completion or payment to subjective "complete satisfaction" allows indefinite payment withholding.',
    suggestedRewrite: 'evaluated against the written acceptance criteria within five (5) business days',
    replaceFn: () => 'evaluated against the written acceptance criteria within five (5) business days',
  },
];

/**
 * Structural / protective clause rules evaluated across text + metadata flags.
 */
const STRUCTURAL_RULES = [
  {
    id: 'bnd_missing_revision_cap',
    category: 'boundaries',
    severity: 'high',
    penalty: 9,
    title: 'Missing explicit revision cap',
    explanation:
      'No numeric revision limit was detected. Without a revision cap, iterative feedback cycles quickly exhaust project margins.',
    suggestedRewrite:
      'Revision Cap: Each milestone includes up to two (2) consolidated rounds of revisions. Additional revision rounds require a signed Change Order.',
    check: ({ text, revisionCap }) => {
      if (Number(revisionCap) > 0) return false;
      const hasBoundedRevisions =
        /\b(?:\d+|one|two|three|four|five)\s*(?:\(\d+\)\s*)?(?:consolidated\s+|structured\s+|defined\s+)?(?:rounds?\s+of\s+)?(?:revisions?|revision\s+rounds?)\b/i.test(
          text
        ) || /\brevision\s+cap\b/i.test(text);
      return !hasBoundedRevisions;
    },
    clause: (ctx) => {
      const cap = Number(ctx.revisionCap) > 0 ? Number(ctx.revisionCap) : 2;
      return `Revision Cap: This engagement includes up to ${cap} consolidated rounds of revisions per milestone. Feedback must be submitted in a single consolidated list; additional rounds require a written Change Order.`;
    },
  },
  {
    id: 'bnd_missing_exclusions',
    category: 'boundaries',
    severity: 'high',
    penalty: 9,
    title: 'Missing out-of-scope exclusions',
    explanation:
      'The SOW does not explicitly state what is excluded. Explicit out-of-scope boundaries are the #1 defense against scope creep.',
    suggestedRewrite:
      'Out-of-Scope Exclusions: Any items not explicitly enumerated in the Deliverables schedule—including net-new features, copywriting, third-party licenses, and post-launch enhancements—are explicitly excluded.',
    check: ({ text, hasExclusions }) => {
      if (hasExclusions) return false;
      const hasExclusionText =
        /\b(?:out of scope|out-of-scope|exclusions?|explicitly excluded|excluded from|not included)\b/i.test(text);
      return !hasExclusionText;
    },
    clause: () =>
      'Out-of-Scope Exclusions: Any work not explicitly enumerated in the Deliverables schedule—including net-new features, third-party licensing fees, copywriting, and post-launch enhancements—is explicitly excluded.',
  },
  {
    id: 'com_missing_payment_schedule',
    category: 'commercial',
    severity: 'high',
    penalty: 10,
    title: 'Missing payment schedule or deposit terms',
    explanation:
      'No upfront deposit, milestone billing, or payment window (e.g., Net 15 / Net 30) was detected in the SOW.',
    suggestedRewrite:
      'Payment Schedule: 50% upfront deposit due upon signing, 25% due upon midpoint milestone delivery, and 25% due Net 15 upon final acceptance.',
    check: ({ text, hasPaymentSchedule }) => {
      if (hasPaymentSchedule) return false;
      const hasPaymentTerms =
        /\b(?:\d+%\s*(?:deposit|upfront|upon|at)|deposit|net\s*15|net\s*30|net\s*7|payment\s+schedule|milestone\s+billing|invoiced?\s+(?:upon|monthly|net))\b/i.test(
          text
        );
      return !hasPaymentTerms;
    },
    clause: () =>
      'Payment Schedule: 50% upfront deposit due upon SOW execution, 25% due upon midpoint milestone delivery, and 25% due Net 15 upon final acceptance.',
  },
  {
    id: 'com_missing_change_rate',
    category: 'commercial',
    severity: 'high',
    penalty: 10,
    title: 'Missing change-order & overage rate clause',
    explanation:
      'Without an explicit change-order process and hourly overage rate, clients assume requested additions are absorbed into the base fee.',
    suggestedRewrite:
      'Change-Order & Overage Rate: Out-of-scope work requires a written Change Order approved in advance and billed at the standard hourly rate ($165/hr) or mutually agreed fixed-fee quote.',
    check: ({ text, hasChangeRate }) => {
      if (hasChangeRate) return false;
      const hasChangeOrderTerms =
        /\b(?:change\s+order|change-order|hourly\s+rate|overage|out-of-scope\s+work|\$\d+(?:,\d{3})*\s*\/?\s*(?:hr|hour))\b/i.test(
          text
        );
      return !hasChangeOrderTerms;
    },
    clause: () =>
      'Change-Order & Overage Rate: Any out-of-scope work or additional hours require a written Change Order approved prior to execution and billed at the agreed hourly rate ($165/hr) or fixed-fee addendum.',
  },
  {
    id: 'acc_missing_signoff_window',
    category: 'acceptance',
    severity: 'high',
    penalty: 12,
    title: 'Missing acceptance criteria & sign-off window',
    explanation:
      'No client review period or deemed-approval clause was found. Unbounded review periods stall milestone sign-off and final invoicing.',
    suggestedRewrite:
      'Acceptance & Sign-Off: Client shall review each deliverable within five (5) business days. Deliverables are deemed approved if no written defect list against agreed acceptance criteria is received within that window.',
    check: ({ text }) => {
      const hasAcceptance =
        /\b(?:acceptance\s+criteria|sign-off|sign\s+off|business\s+days?|deemed\s+approved|written\s+approval|client\s+approval|review\s+window)\b/i.test(
          text
        );
      return !hasAcceptance;
    },
    clause: () =>
      'Acceptance & Sign-Off Window: Client shall review each deliverable within five (5) business days of submission. Deliverables are deemed approved if no written defect list tied to the agreed acceptance criteria is submitted within that window.',
  },
  {
    id: 'acc_missing_concrete_deliverables',
    category: 'acceptance',
    severity: 'low',
    penalty: 5,
    title: 'Lack of concrete deliverable artifacts',
    explanation:
      'The SOW text lacks explicit deliverable nouns (e.g., milestones, screens, modules, prototypes, APIs, documentation) needed for objective verification.',
    suggestedRewrite:
      'Deliverables Schedule: All deliverables, milestones, and technical artifacts are enumerated in the attached Deliverables schedule and verified against written acceptance criteria.',
    check: ({ text }) => {
      const trimmed = (text || '').trim();
      if (trimmed.length < 40) return true;
      const hasDeliverableNouns =
        /\b(?:deliverables?|milestones?|phases?|sprints?|wireframes?|prototypes?|modules?|pages?|screens?|components?|apis?|documentation|audit|architecture|design\s+system|portal|platform)\b/i.test(
          trimmed
        );
      return !hasDeliverableNouns;
    },
    clause: () =>
      'Deliverables Schedule: All project deliverables, milestones, and technical artifacts are enumerated in the signed Deliverables schedule and verified against written acceptance criteria.',
  },
];

export const RISK_RULES = [
  ...PHRASE_RULES.map(({ id, category, severity, penalty, title }) => ({
    id,
    category,
    severity,
    penalty,
    title,
    type: 'phrase',
  })),
  ...STRUCTURAL_RULES.map(({ id, category, severity, penalty, title }) => ({
    id,
    category,
    severity,
    penalty,
    title,
    type: 'structural',
  })),
];

function matchCase(original, replacement) {
  if (!original || !replacement) return replacement;
  if (original[0] === original[0].toUpperCase() && original[0] !== original[0].toLowerCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

function gradeFromScore(score) {
  if (score >= 90) return { grade: 'A', riskLevel: 'low' };
  if (score >= 80) return { grade: 'B', riskLevel: 'low' };
  if (score >= 65) return { grade: 'C', riskLevel: 'moderate' };
  if (score >= 45) return { grade: 'D', riskLevel: 'high' };
  return { grade: 'F', riskLevel: 'critical' };
}

function buildSummary({ score, grade, riskLevel, findings, categories }) {
  if (findings.length === 0) {
    return `Scope Clarity Score ${score}/100 (Grade ${grade}, ${riskLevel} risk). Strong contractual boundaries across ambiguity, deliverables, commercial terms, and client sign-off.`;
  }

  const highCount = findings.filter((f) => f.severity === 'high').length;
  const weakestCategory = Object.entries(categories).sort((a, b) => a[1] - b[1])[0][0];

  return `Scope Clarity Score ${score}/100 (Grade ${grade}, ${riskLevel} risk). Detected ${findings.length} scope risk${
    findings.length === 1 ? '' : 's'
  } (${highCount} high-severity); primary exposure is in ${weakestCategory}. Use Auto-Harden SOW to rewrite ambiguous clauses and append missing protections.`;
}

/**
 * Analyzes an SOW for scope-creep risks and generates hardened replacement text.
 *
 * @param {object|string} input
 * @param {string} [input.text]
 * @param {number|null} [input.revisionCap]
 * @param {boolean} [input.hasExclusions]
 * @param {boolean} [input.hasPaymentSchedule]
 * @param {boolean} [input.hasChangeRate]
 */
export function analyzeScope(input = {}) {
  const params =
    typeof input === 'string'
      ? { text: input }
      : {
          text: typeof input.text === 'string' ? input.text : typeof input.sowText === 'string' ? input.sowText : '',
          revisionCap: input.revisionCap ?? null,
          hasExclusions: Boolean(input.hasExclusions),
          hasPaymentSchedule: Boolean(input.hasPaymentSchedule),
          hasChangeRate: Boolean(input.hasChangeRate),
        };

  const rawText = params.text || '';
  const categories = {
    ambiguity: CATEGORY_MAX,
    boundaries: CATEGORY_MAX,
    commercial: CATEGORY_MAX,
    acceptance: CATEGORY_MAX,
  };

  const findings = [];
  let hardenedText = rawText.trim();

  // 1. Run phrase-level rules against original text and apply clean replacements to hardenedText
  for (const rule of PHRASE_RULES) {
    if (rule.guardNegative && rule.guardNegative.test(rawText)) {
      continue;
    }

    const regex = new RegExp(rule.pattern.source, rule.pattern.flags);
    const matches = [...rawText.matchAll(regex)];
    if (matches.length === 0) continue;

    // Apply penalty once per rule (plus minor diminishing penalty for repeated occurrences, capped)
    const repeatPenalty = Math.min(3, matches.length - 1);
    categories[rule.category] = Math.max(0, categories[rule.category] - (rule.penalty + repeatPenalty));

    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      findings.push({
        id: matches.length === 1 ? rule.id : `${rule.id}_${i + 1}`,
        severity: rule.severity,
        category: rule.category,
        phrase: m[0],
        title: rule.title,
        explanation: rule.explanation,
        suggestedRewrite: rule.suggestedRewrite,
        index: typeof m.index === 'number' ? m.index : -1,
      });
    }

    // Apply replacement to hardenedText
    const replaceRegex = new RegExp(rule.pattern.source, rule.pattern.flags);
    hardenedText = hardenedText.replace(replaceRegex, (matched) => {
      const rep = rule.replaceFn ? rule.replaceFn(matched) : rule.suggestedRewrite;
      return matchCase(matched, rep);
    });
  }

  // Normalize any duplicate spaces or awkward punctuation introduced by phrase rewrites
  hardenedText = hardenedText
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+,/g, ',')
    .replace(/\s+\./g, '.')
    .replace(/\.{2,}/g, '.')
    .trim();

  // 2. Run structural / missing-clause rules
  const clausesToAppend = [];
  for (const rule of STRUCTURAL_RULES) {
    if (rule.check(params)) {
      categories[rule.category] = Math.max(0, categories[rule.category] - rule.penalty);
      findings.push({
        id: rule.id,
        severity: rule.severity,
        category: rule.category,
        phrase: null,
        title: rule.title,
        explanation: rule.explanation,
        suggestedRewrite: rule.suggestedRewrite,
        index: -1,
      });
      clausesToAppend.push(rule.clause(params));
    }
  }

  if (clausesToAppend.length > 0) {
    const header = hardenedText.length > 0 ? '\n\nScopeLock Protective Clauses:\n' : 'ScopeLock Protective Clauses:\n';
    hardenedText = `${hardenedText}${header}${clausesToAppend.map((c) => `- ${c}`).join('\n')}`.trim();
  }

  // Sort findings: high -> medium -> low, then by index
  const severityOrder = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) => {
    const sDiff = (severityOrder[a.severity] ?? 3) - (severityOrder[b.severity] ?? 3);
    if (sDiff !== 0) return sDiff;
    return a.index - b.index;
  });

  const score = Math.max(
    0,
    Math.min(100, categories.ambiguity + categories.boundaries + categories.commercial + categories.acceptance)
  );
  const { grade, riskLevel } = gradeFromScore(score);
  const summary = buildSummary({ score, grade, riskLevel, findings, categories });

  return {
    score,
    grade,
    riskLevel,
    summary,
    categories,
    findings,
    hardenedText,
  };
}

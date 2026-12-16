/**
 * ScopeLock — Safe, Draft-Only Gmail CLI Bridge
 * Strictly creates Gmail drafts via `gmail mutate create-draft`.
 * NEVER sends emails directly; all client communications remain drafts for human review.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function buildCloudDraftFallback(recipient, cleanSubject, content) {
  return {
    ok: true,
    mode: 'draft_only_cloud',
    dryRun: false,
    recipient,
    subject: cleanSubject,
    gmailComposeUrl: `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(recipient)}&su=${encodeURIComponent(cleanSubject)}&body=${encodeURIComponent(content)}`,
    mailtoUrl: `mailto:${encodeURIComponent(recipient)}?subject=${encodeURIComponent(cleanSubject)}&body=${encodeURIComponent(content)}`,
    cliOutput: 'Cloud mode: local Gmail CLI is unavailable on serverless hosts. Open the pre-filled Gmail Compose link to review and save or send manually.',
  };
}

/**
 * Creates a Gmail draft (strictly draft-only, never sends).
 *
 * @param {object} params
 * @param {string} params.to - Recipient email address
 * @param {string} params.subject - Email subject line
 * @param {string} [params.bodyMarkdown] - Markdown body for the draft
 * @param {string} [params.body] - Fallback alias for bodyMarkdown
 */
export async function createGmailDraft({ to, subject, bodyMarkdown, body } = {}) {
  const recipient = typeof to === 'string' ? to.trim() : '';
  const cleanSubject = typeof subject === 'string' ? subject.trim() : '';
  const content = typeof bodyMarkdown === 'string' ? bodyMarkdown : typeof body === 'string' ? body : '';

  if (!recipient || !EMAIL_REGEX.test(recipient)) {
    const err = new Error('A valid recipient email address ("to") is required.');
    err.statusCode = 400;
    throw err;
  }

  if (!cleanSubject) {
    const err = new Error('A non-empty email "subject" is required.');
    err.statusCode = 400;
    throw err;
  }

  if (!content.trim()) {
    const err = new Error('A non-empty email body ("bodyMarkdown") is required.');
    err.statusCode = 400;
    throw err;
  }

  if (process.env.SCOPELOCK_GMAIL_DRY_RUN === '1') {
    return {
      ok: true,
      mode: 'draft_only',
      dryRun: true,
      recipient,
      subject: cleanSubject,
      cliOutput: `[DRY RUN] Draft created for ${recipient} ("${cleanSubject}")`,
    };
  }

  if (process.env.VERCEL === '1') {
    return buildCloudDraftFallback(recipient, cleanSubject, content);
  }

  // Strictly invoke `gmail mutate create-draft` — never send.
  const args = [
    'mutate',
    'create-draft',
    '--to',
    recipient,
    '--subject',
    cleanSubject,
    '--md',
    '--body',
    content,
  ];

  try {
    const { stdout, stderr } = await execFileAsync('gmail', args, { timeout: 15000 });
    return {
      ok: true,
      mode: 'draft_only',
      dryRun: false,
      recipient,
      subject: cleanSubject,
      cliOutput: (stdout || stderr || 'Draft created').trim(),
    };
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return buildCloudDraftFallback(recipient, cleanSubject, content);
    }
    const detail = (error.stderr || error.stdout || error.message || 'Gmail CLI execution failed').trim();
    const err = new Error(`Failed to create Gmail draft: ${detail}`);
    err.statusCode = 502;
    throw err;
  }
}

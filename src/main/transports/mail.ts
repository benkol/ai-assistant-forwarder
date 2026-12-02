// Shared email types and helpers for the Gmail and Microsoft transports.

import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import type { DigestAttachment } from '../digest.js';

export interface OutMail {
  to: string;
  subject: string;
  text: string;
  attachments?: DigestAttachment[];
  inReplyTo?: string;
}

export interface InMail {
  id: string;
  messageId: string;
  from: string;
  subject: string;
  text: string;
  /** When the sender sent it (Date header), ms. */
  sentAt: number;
  /** DKIM or DMARC passed for the sender's domain. Unverified mail never runs commands. */
  verified: boolean;
}

export interface EmailTransport {
  readonly provider: 'google' | 'microsoft';
  readonly address: string;
  send(mail: OutMail, opts?: { tidySent?: boolean }): Promise<{ messageId: string }>;
  /** Needs inbox access. Mail from `from` received after `sinceMs`. */
  fetchFrom(from: string, sinceMs: number): Promise<InMail[]>;
  /** Needs inbox access. Moves older app emails out of Sent. Returns how many. */
  cleanupSent(): Promise<number>;
}

export const APP_HEADER = 'X-AI-Assistant-Forwarder';

export function newMessageId(fromAddress: string) {
  const domain = fromAddress.split('@')[1] ?? 'localhost';
  return `<aaf.${Date.now()}.${crypto.randomBytes(6).toString('hex')}@${domain}>`;
}

export async function buildMime(from: string, mail: OutMail, messageId: string): Promise<Buffer> {
  const t = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
  const info = await t.sendMail({
    from,
    to: mail.to,
    subject: mail.subject,
    text: mail.text,
    messageId,
    inReplyTo: mail.inReplyTo,
    references: mail.inReplyTo,
    headers: { [APP_HEADER]: '1' },
    attachments: (mail.attachments ?? []).map((a) => ({ filename: a.fileName, path: a.path, contentType: a.mimetype })),
  });
  return info.message as Buffer;
}

/**
 * Checks an Authentication-Results header for a DKIM or DMARC pass that
 * belongs to the sender's domain. "From" alone can be forged.
 */
export function authPassed(authResults: string[], fromAddress: string): boolean {
  const domain = fromAddress.split('@')[1]?.toLowerCase();
  if (!domain) return false;
  const matches = (d?: string) => !!d && (d.toLowerCase() === domain || domain.endsWith(`.${d.toLowerCase()}`));
  for (const h of authResults) {
    for (const m of h.matchAll(/dkim=pass[^;]*?header\.(?:d|i)=@?([a-z0-9.-]+)/gi)) if (matches(m[1])) return true;
    for (const m of h.matchAll(/dmarc=pass[^;]*?header\.from=([a-z0-9.-]+)/gi)) if (matches(m[1])) return true;
  }
  return false;
}

export function addressOf(fromHeader: string): string {
  const m = fromHeader.match(/<([^>]+)>/);
  return (m ? m[1] : fromHeader).trim().toLowerCase();
}

/** Readable error from a Google / Microsoft API response. */
export async function apiError(res: Response, what: string): Promise<Error> {
  let detail = '';
  try {
    const j = (await res.json()) as { error?: { message?: string } | string };
    detail = typeof j.error === 'string' ? j.error : (j.error?.message ?? '');
  } catch { /* not JSON */ }
  const e = new Error(`${what} failed (${res.status})${detail ? `: ${detail}` : ''}`) as Error & { status?: number };
  e.status = res.status;
  return e;
}

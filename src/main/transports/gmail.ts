// Gmail API transport. Sending needs only gmail.send. Reading replies and
// tidying the Sent folder need gmail.modify, which is asked for separately.
//
// Gmail keeps a copy of every message sent through the API in Sent, just like
// SMTP. With gmail.modify we move the app's own copies to Trash by id.

import fs from 'node:fs';
import { DIGEST_SUBJECT_TAG } from '../digest.js';
import { apiError, authPassed, addressOf, buildMime, newMessageId, type EmailTransport, type InMail, type OutMail } from './mail.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const GMAIL_BASE = 'https://gmail.googleapis.com';

export class GmailTransport implements EmailTransport {
  readonly provider = 'google' as const;

  constructor(
    readonly address: string,
    private token: () => Promise<string>,
    private canModify: () => boolean,
    private fetchImpl: typeof fetch = fetch,
    private base = GMAIL_BASE,
  ) {}

  private async call(path: string, init: RequestInit = {}) {
    const res = await this.fetchImpl(`${this.base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${await this.token()}`, ...(init.headers ?? {}) },
    });
    if (!res.ok) throw await apiError(res, 'Gmail');
    return res.status === 204 ? {} : res.json();
  }

  async send(mail: OutMail, opts: { tidySent?: boolean } = {}) {
    for (const a of mail.attachments ?? []) if (!fs.existsSync(a.path)) throw new Error(`Missing file ${a.fileName}`);
    const messageId = newMessageId(this.address);
    const raw = await buildMime(this.address, mail, messageId);
    const sent: any = await this.call('/upload/gmail/v1/users/me/messages/send?uploadType=media', {
      method: 'POST',
      headers: { 'Content-Type': 'message/rfc822' },
      body: new Uint8Array(raw),
    });
    if (opts.tidySent && this.canModify() && sent?.id) {
      try { await this.call(`/gmail/v1/users/me/messages/${sent.id}/trash`, { method: 'POST' }); } catch { /* not fatal */ }
    }
    return { messageId };
  }

  async fetchFrom(from: string, sinceMs: number): Promise<InMail[]> {
    if (!this.canModify()) return [];
    const q = `from:${from} after:${Math.floor(sinceMs / 1000)}`;
    const list: any = await this.call(`/gmail/v1/users/me/messages?maxResults=20&q=${encodeURIComponent(q)}`);
    const out: InMail[] = [];
    for (const { id } of list.messages ?? []) {
      const m: any = await this.call(`/gmail/v1/users/me/messages/${id}?format=full`);
      const headers: { name: string; value: string }[] = m.payload?.headers ?? [];
      const h = (n: string) => headers.filter((x) => x.name.toLowerCase() === n.toLowerCase()).map((x) => x.value);
      const fromAddr = addressOf(h('From')[0] ?? '');
      const date = Date.parse(h('Date')[0] ?? '') || Number(m.internalDate);
      out.push({
        id,
        messageId: h('Message-ID')[0] ?? h('Message-Id')[0] ?? '',
        from: fromAddr,
        subject: h('Subject')[0] ?? '',
        text: extractText(m.payload),
        sentAt: date,
        verified: fromAddr === from.toLowerCase() && authPassed(h('Authentication-Results'), fromAddr),
      });
    }
    return out;
  }

  async cleanupSent() {
    if (!this.canModify()) return 0;
    const q = `in:sent subject:"${DIGEST_SUBJECT_TAG}"`;
    let n = 0;
    let page: string | undefined;
    do {
      const list: any = await this.call(`/gmail/v1/users/me/messages?maxResults=100&q=${encodeURIComponent(q)}${page ? `&pageToken=${page}` : ''}`);
      for (const { id } of list.messages ?? []) {
        await this.call(`/gmail/v1/users/me/messages/${id}/trash`, { method: 'POST' });
        n++;
      }
      page = list.nextPageToken;
    } while (page && n < 2000);
    return n;
  }
}

function decode(data?: string) {
  return data ? Buffer.from(data, 'base64url').toString('utf8') : '';
}

export function extractText(part: any): string {
  if (!part) return '';
  if (part.mimeType === 'text/plain') return decode(part.body?.data);
  for (const p of part.parts ?? []) {
    const t = extractText(p);
    if (t) return t;
  }
  if (part.mimeType === 'text/html') return htmlToText(decode(part.body?.data));
  return '';
}

export function htmlToText(html: string) {
  return html
    .replace(/<(br|\/p|\/div|\/li)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

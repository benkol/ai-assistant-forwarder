// Gmail API transport. Sending needs only gmail.send. Tidying the Sent folder
// needs gmail.modify, which is asked for separately.
//
// Gmail keeps a copy of every message sent through the API in Sent, just like
// SMTP. With gmail.modify we move the app's own copies to Trash by id.

import fs from 'node:fs';
import { DIGEST_SUBJECT_TAG } from '../digest.js';
import { apiError, buildMime, newMessageId, type EmailTransport, type OutMail } from './mail.js';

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


// Microsoft Graph transport (Outlook.com, Hotmail, Microsoft 365).
//
// Small emails go through /me/sendMail with saveToSentItems=false, so nothing
// lands in Sent. Graph caps that request at 4 MB, so larger emails are built
// as a draft, files are uploaded in chunks, the draft is sent, and the Sent
// copy is moved to Deleted Items.

import fs from 'node:fs';
import { DIGEST_SUBJECT_TAG } from '../digest.js';
import { APP_HEADER, apiError, authPassed, addressOf, newMessageId, type EmailTransport, type InMail, type OutMail } from './mail.js';
import { htmlToText } from './gmail.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
const SMALL_LIMIT = 3 * 1024 * 1024;
const CHUNK = 4 * 320 * 1024; // must be a multiple of 320 KiB

export class GraphTransport implements EmailTransport {
  readonly provider = 'microsoft' as const;

  constructor(
    readonly address: string,
    private token: () => Promise<string>,
    private fetchImpl: typeof fetch = fetch,
    private base = GRAPH_BASE,
  ) {}

  private async call(path: string, init: RequestInit = {}, extraHeaders: Record<string, string> = {}) {
    const res = await this.fetchImpl(path.startsWith('http') ? path : `${this.base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${await this.token()}`, 'Content-Type': 'application/json', ...extraHeaders },
    });
    if (!res.ok) throw await apiError(res, 'Outlook');
    if (res.status === 202 || res.status === 204) return {};
    const text = await res.text();
    return text ? JSON.parse(text) : {};
  }

  private message(mail: OutMail, messageId: string) {
    return {
      subject: mail.subject,
      body: { contentType: 'Text', content: mail.text },
      toRecipients: [{ emailAddress: { address: mail.to } }],
      internetMessageId: messageId,
      internetMessageHeaders: [{ name: APP_HEADER, value: '1' }],
    };
  }

  async send(mail: OutMail) {
    const messageId = newMessageId(this.address);
    const files = mail.attachments ?? [];
    const total = files.reduce((n, f) => n + f.size, 0);

    if (total * 1.37 < SMALL_LIMIT) {
      const message: any = this.message(mail, messageId);
      message.attachments = files.map((f) => ({
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: f.fileName,
        contentType: f.mimetype,
        contentBytes: fs.readFileSync(f.path).toString('base64'),
      }));
      await this.call('/me/sendMail', { method: 'POST', body: JSON.stringify({ message, saveToSentItems: false }) });
      return { messageId };
    }

    const draft: any = await this.call('/me/messages', { method: 'POST', body: JSON.stringify(this.message(mail, messageId)) });
    for (const f of files) {
      const session: any = await this.call(`/me/messages/${draft.id}/attachments/createUploadSession`, {
        method: 'POST',
        body: JSON.stringify({ AttachmentItem: { attachmentType: 'file', name: f.fileName, size: f.size, contentType: f.mimetype } }),
      });
      const data = fs.readFileSync(f.path);
      for (let start = 0; start < data.length; start += CHUNK) {
        const chunk = data.subarray(start, Math.min(start + CHUNK, data.length));
        // The upload URL is pre-authorised; it must not get our token.
        const res = await this.fetchImpl(session.uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Length': String(chunk.length), 'Content-Range': `bytes ${start}-${start + chunk.length - 1}/${data.length}` },
          body: new Uint8Array(chunk),
        });
        if (!res.ok) throw await apiError(res, 'Outlook file upload');
      }
    }
    await this.call(`/me/messages/${draft.id}/send`, { method: 'POST' });
    await this.moveSentCopy(messageId).catch(() => {});
    return { messageId };
  }

  private async moveSentCopy(messageId: string) {
    // The Sent copy can take a moment to appear.
    for (let i = 0; i < 5; i++) {
      const filter = encodeURIComponent(`internetMessageId eq '${messageId.replace(/'/g, "''")}'`);
      const r: any = await this.call(`/me/mailFolders/sentitems/messages?$filter=${filter}&$select=id`);
      if (r.value?.length) {
        for (const m of r.value) await this.call(`/me/messages/${m.id}/move`, { method: 'POST', body: JSON.stringify({ destinationId: 'deleteditems' }) });
        return;
      }
      await new Promise((res) => setTimeout(res, 2000));
    }
  }

  async fetchFrom(from: string, sinceMs: number): Promise<InMail[]> {
    const filter = encodeURIComponent(`receivedDateTime ge ${new Date(sinceMs).toISOString()} and from/emailAddress/address eq '${from.replace(/'/g, "''")}'`);
    const r: any = await this.call(
      `/me/messages?$top=20&$filter=${filter}&$select=id,subject,body,from,sentDateTime,internetMessageId,internetMessageHeaders`,
      {},
      { Prefer: 'outlook.body-content-type="text"' },
    );
    return (r.value ?? []).map((m: any): InMail => {
      const fromAddr = addressOf(m.from?.emailAddress?.address ?? '');
      const auth = (m.internetMessageHeaders ?? []).filter((h: any) => /^authentication-results$/i.test(h.name)).map((h: any) => h.value);
      const body = m.body?.contentType === 'html' ? htmlToText(m.body.content ?? '') : (m.body?.content ?? '');
      return {
        id: m.id,
        messageId: m.internetMessageId ?? '',
        from: fromAddr,
        subject: m.subject ?? '',
        text: body,
        sentAt: Date.parse(m.sentDateTime) || Date.now(),
        verified: fromAddr === from.toLowerCase() && authPassed(auth, fromAddr),
      };
    });
  }

  async cleanupSent() {
    const filter = encodeURIComponent(`startswith(subject,'${DIGEST_SUBJECT_TAG}')`);
    let url: string | undefined = `/me/mailFolders/sentitems/messages?$top=100&$select=id&$filter=${filter}`;
    let n = 0;
    while (url && n < 2000) {
      const r: any = await this.call(url);
      for (const m of r.value ?? []) {
        await this.call(`/me/messages/${m.id}/move`, { method: 'POST', body: JSON.stringify({ destinationId: 'deleteditems' }) });
        n++;
      }
      url = r['@odata.nextLink'];
    }
    return n;
  }
}

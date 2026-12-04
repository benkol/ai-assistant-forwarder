import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GmailTransport } from '../src/main/transports/gmail.js';
import { GraphTransport } from '../src/main/transports/graph.js';
import { authPassed } from '../src/main/transports/mail.js';
import { OAuthManager, NeedsSignIn } from '../src/main/transports/oauth.js';
import { SecretStore, testCipher } from '../src/main/store.js';
import { fakeFetch } from './fakeMail.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aaf-t-'));
const token = async () => 'ACCESS';

function file(size: number, name = 'f.bin') {
  const p = path.join(tmp(), name);
  fs.writeFileSync(p, Buffer.alloc(size, 1));
  return { path: p, fileName: name, mimetype: 'application/octet-stream', size };
}

describe('Gmail transport', () => {
  it('sends raw MIME with attachments and trashes the Sent copy when allowed', async () => {
    const f = fakeFetch({
      'POST /upload/gmail/v1/users/me/messages/send': () => ({ json: { id: 'G1' } }),
      'POST /gmail/v1/users/me/messages/G1/trash': () => ({ json: {} }),
    });
    const g = new GmailTransport('me@gmail.com', token, () => true, f.impl);
    const att = file(10, '2026-12-02_140100_Family_Mom_image.jpg');
    const r = await g.send({ to: 'me@mail.instinct.com', subject: '[WhatsApp digest] 1 message', text: 'Hello', attachments: [att] }, { tidySent: true });
    expect(r.messageId).toMatch(/^<aaf\./);
    const send = f.calls[0];
    expect(send.headers.authorization).toBe('Bearer ACCESS');
    expect(send.headers['content-type']).toBe('message/rfc822');
    expect(send.body).toContain('To: me@mail.instinct.com');
    expect(send.body.toLowerCase()).toContain('x-ai-assistant-forwarder: 1');
    expect(send.body).toContain('filename=2026-12-02_140100_Family_Mom_image.jpg');
    expect(f.calls[1].url).toContain('/G1/trash');
  });

  it('does not touch Sent or read mail without the extra permission', async () => {
    const f = fakeFetch({ 'POST /upload/gmail/v1/users/me/messages/send': () => ({ json: { id: 'G1' } }) });
    const g = new GmailTransport('me@gmail.com', token, () => false, f.impl);
    await g.send({ to: 'a@b.co', subject: 's', text: 't' }, { tidySent: true });
    expect(f.calls).toHaveLength(1);
    expect(await g.fetchFrom('bot@mail.grokbot.com', 0)).toEqual([]);
  });

  it('reads replies and marks forged senders as unverified', async () => {
    const b64 = (s: string) => Buffer.from(s).toString('base64url');
    const msg = (id: string, auth: string) => ({
      json: {
        id, internalDate: '1800000000000',
        payload: {
          mimeType: 'multipart/alternative',
          headers: [
            { name: 'From', value: 'Grok <bot@mail.grokbot.com>' }, { name: 'Subject', value: 'Re' },
            { name: 'Date', value: 'Wed, 02 Dec 2026 14:00:00 +0000' }, { name: 'Authentication-Results', value: auth },
          ],
          parts: [{ mimeType: 'text/plain', body: { data: b64('SEND-AS-ME\nTo: X\nMessage: y') } }],
        },
      },
    });
    const f = fakeFetch({
      'GET /messages?': () => ({ json: { messages: [{ id: 'A' }, { id: 'B' }] } }),
      'GET /messages/A': () => msg('A', 'mx.google.com; dkim=pass header.i=@mail.grokbot.com; spf=pass'),
      'GET /messages/B': () => msg('B', 'mx.google.com; dkim=fail; spf=softfail; dmarc=fail header.from=mail.grokbot.com'),
    });
    const g = new GmailTransport('me@gmail.com', token, () => true, f.impl);
    const got = await g.fetchFrom('bot@mail.grokbot.com', 0);
    expect(got.map((m) => [m.id, m.verified])).toEqual([['A', true], ['B', false]]);
    expect(got[0].text).toContain('SEND-AS-ME');
    expect(got[0].sentAt).toBe(Date.parse('2026-12-02T14:00:00Z'));
  });
});

describe('Microsoft transport', () => {
  it('sends small mail with saveToSentItems=false', async () => {
    const f = fakeFetch({ 'POST /me/sendMail': () => ({ status: 202 }) });
    const g = new GraphTransport('me@outlook.com', token, f.impl);
    await g.send({ to: 'x@muse.ai', subject: 's', text: 't', attachments: [file(100)] });
    expect(f.calls[0].body.saveToSentItems).toBe(false);
    expect(f.calls[0].body.message.attachments[0].contentBytes).toBe(Buffer.alloc(100, 1).toString('base64'));
  });

  it('uploads large files in chunks without our token, then moves the Sent copy out', async () => {
    const f = fakeFetch({
      'POST /me/messages/D1/attachments/createUploadSession': () => ({ json: { uploadUrl: 'https://upload.example/session1' } }),
      'PUT upload.example/session1': () => ({ json: {} }),
      'POST /me/messages/D1/send': () => ({ status: 202 }),
      'GET /me/mailFolders/sentitems/messages': () => ({ json: { value: [{ id: 'S1' }] } }),
      'POST /me/messages/S1/move': () => ({ json: {} }),
      'POST /me/messages': () => ({ json: { id: 'D1' } }),
    });
    const g = new GraphTransport('me@outlook.com', token, f.impl);
    await g.send({ to: 'x@muse.ai', subject: 's', text: 't', attachments: [file(3 * 1024 * 1024)] });
    const puts = f.calls.filter((c) => c.method === 'PUT');
    expect(puts.length).toBe(3);
    expect(puts.every((p) => !p.headers.authorization)).toBe(true);
    expect(puts[0].headers['content-range']).toBe(`bytes 0-${4 * 320 * 1024 - 1}/${3 * 1024 * 1024}`);
    expect(f.calls.at(-1)!.body).toEqual({ destinationId: 'deleteditems' });
  });
});

describe('sender checks', () => {
  it('needs DKIM or DMARC to pass for the sender domain', () => {
    expect(authPassed(['x; dkim=pass header.d=muse.ai'], 'me@muse.ai')).toBe(true);
    expect(authPassed(['x; dmarc=pass (p=REJECT) header.from=muse.ai'], 'me@muse.ai')).toBe(true);
    expect(authPassed(['x; dkim=pass header.d=evil.com'], 'me@muse.ai')).toBe(false);
    expect(authPassed([], 'me@muse.ai')).toBe(false);
  });
});

describe('OAuth', () => {
  it('signs in through the loopback redirect with PKCE and stores tokens encrypted', async () => {
    const idToken = `x.${Buffer.from(JSON.stringify({ email: 'me@gmail.com' })).toString('base64url')}.y`;
    const f = fakeFetch({
      'POST oauth2.googleapis.com/token': (c) => {
        expect(c.body).toContain('code=THE_CODE');
        expect(c.body).toContain('code_verifier=');
        return { json: { access_token: 'AT', refresh_token: 'RT', expires_in: 3600, scope: 'openid email https://www.googleapis.com/auth/gmail.send', id_token: idToken } };
      },
    });
    const dir = tmp();
    const secrets = new SecretStore(dir, testCipher);
    let opened = '';
    const o = new OAuthManager({ google: { clientId: 'CID', clientSecret: 'CS' } }, secrets, async (url) => {
      opened = url;
      const u = new URL(url);
      const cb = new URL(u.searchParams.get('redirect_uri')!);
      expect(cb.hostname).toBe('127.0.0.1');
      cb.searchParams.set('code', 'THE_CODE');
      cb.searchParams.set('state', u.searchParams.get('state')!);
      await fetch(cb);
    }, f.impl);
    const t = await o.signIn('google', false);
    expect(t.email).toBe('me@gmail.com');
    expect(opened).toContain('code_challenge_method=S256');
    expect(opened).not.toContain('gmail.modify');
    expect(fs.readFileSync(path.join(dir, 'oauth.bin'), 'utf8')).toMatch(/^TEST:/);
    expect(await o.accessToken()).toBe('AT');
  });

  it('explains what to do when the send permission was unticked on Google\'s screen', async () => {
    const idToken = `x.${Buffer.from(JSON.stringify({ email: 'me@gmail.com' })).toString('base64url')}.y`;
    const f = fakeFetch({ 'POST oauth2.googleapis.com/token': () => ({ json: { access_token: 'AT', refresh_token: 'RT', expires_in: 3600, scope: 'openid email', id_token: idToken } }) });
    const secrets = new SecretStore(tmp(), testCipher);
    const o = new OAuthManager({ google: { clientId: 'CID' } }, secrets, async (url) => {
      const u = new URL(url);
      const cb = new URL(u.searchParams.get('redirect_uri')!);
      cb.searchParams.set('code', 'C');
      cb.searchParams.set('state', u.searchParams.get('state')!);
      await fetch(cb);
    }, f.impl);
    await expect(o.signIn('google', false)).rejects.toThrow(/keep "Send email on your behalf" ticked/);
    expect(o.tokens()).toBeNull();
  });

  it('asks the user to sign in again when the refresh token is revoked', async () => {
    const f = fakeFetch({ 'POST oauth2.googleapis.com/token': () => ({ status: 400, json: { error: 'invalid_grant' } }) });
    const secrets = new SecretStore(tmp(), testCipher);
    await secrets.set('oauth', JSON.stringify({ provider: 'google', accessToken: 'old', refreshToken: 'RT', expiresAt: 0, scope: '', email: 'me@gmail.com' }));
    const o = new OAuthManager({ google: { clientId: 'CID' } }, secrets, () => {}, f.impl);
    await expect(o.accessToken()).rejects.toBeInstanceOf(NeedsSignIn);
  });
});

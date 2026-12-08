// Demo mode (AAF_DEMO=1): a simulated WhatsApp and simulated Google/Microsoft
// servers, so the app can be tried and screenshotted without real accounts.
// Nothing leaves the computer in demo mode.

import { EventEmitter } from 'node:events';
import type { BaileysLike, SockLike } from './whatsapp/core.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const isDemo = () => process.env.AAF_DEMO === '1';

const ME = '447700900001';
const GROUPS = [
  ['120363000000000001@g.us', 'Family Group 🏡'],
  ['120363000000000002@g.us', 'Book Club'],
  ['120363000000000003@g.us', 'School Parents 5B'],
  ['120363000000000004@g.us', 'Neighbourhood Watch'],
];
const PEOPLE = [
  ['447700900123@s.whatsapp.net', 'Alice Smith'],
  ['447700900456@s.whatsapp.net', 'Dan (brother)'],
  ['447700900789@s.whatsapp.net', 'Dr. Patel Surgery'],
];
const LINES = [
  ['120363000000000001@g.us', '447700900123@s.whatsapp.net', 'Alice', "Who's coming for lunch on Sunday?"],
  ['120363000000000001@g.us', '447700900456@s.whatsapp.net', 'Dan', 'Me! Can I bring Sara?'],
  ['447700900789@s.whatsapp.net', '447700900789@s.whatsapp.net', 'Dr. Patel Surgery', 'Reminder: your appointment is on Thursday at 10:30.'],
  ['120363000000000002@g.us', '447700900123@s.whatsapp.net', 'Alice', 'Next book: "The Remains of the Day". Meeting on the 14th.'],
];

class DemoSock implements SockLike {
  ev = new EventEmitter();
  user?: { id: string; lid?: string; name?: string };
  private timers: NodeJS.Timeout[] = [];
  private n = 0;
  constructor(private opts: any) {
    const later = (ms: number, fn: () => void) => this.timers.push(setTimeout(fn, ms));
    const registered = !!opts.auth.creds.registered;
    if (!registered) {
      later(400, () => this.ev.emit('connection.update', { qr: `DEMO-QR-${Date.now()}-scan-me-this-is-not-real` }));
      later(Number(process.env.AAF_DEMO_SCAN_MS ?? 6000), () => this.open());
    } else {
      later(800, () => this.open());
    }
  }
  private open() {
    this.user = { id: `${ME}:7@s.whatsapp.net`, lid: '99000000000001@lid', name: 'Sam Demo' };
    this.opts.auth.creds.registered = true;
    this.opts.auth.creds.me = { id: this.user.id, lid: this.user.lid, name: this.user.name };
    this.ev.emit('creds.update', { registered: true, me: this.opts.auth.creds.me });
    this.ev.emit('connection.update', { connection: 'open' });
    this.ev.emit('contacts.upsert', PEOPLE.map(([id, name]) => ({ id, name })));
    this.ev.emit('chats.upsert', [...GROUPS, ...PEOPLE].map(([id, name], i) => ({ id, name, conversationTimestamp: Math.floor(Date.now() / 1000) - i * 3700 })));
    let i = 0;
    const tick = () => {
      const [chat, sender, push, text] = LINES[i++ % LINES.length];
      const group = chat.endsWith('@g.us');
      this.ev.emit('messages.upsert', {
        type: 'notify',
        messages: [{
          key: { id: `DEMO${Date.now()}${i}`, remoteJid: chat, participant: group ? sender : undefined, fromMe: false },
          pushName: push, messageTimestamp: Math.floor(Date.now() / 1000), message: { conversation: text },
        }],
      });
    };
    this.timers.push(setInterval(tick, Number(process.env.AAF_DEMO_TICK_MS ?? 15_000)));
    setTimeout(tick, 1500);
  }
  async sendMessage(jid: string, content: any) {
    return { key: { id: `DEMOSENT${++this.n}`, remoteJid: jid, fromMe: true }, content };
  }
  async groupFetchAllParticipating() {
    return Object.fromEntries(GROUPS.map(([id, subject]) => [id, { id, subject }]));
  }
  async onWhatsApp(...jids: string[]) { return jids.map((jid) => ({ jid, exists: true })); }
  async requestPairingCode(_phone: string) { return 'DEMO1234'; }
  async logout() { this.end(); }
  end() { for (const t of this.timers) { clearTimeout(t); clearInterval(t); } }
}

export const demoBaileys = (real: { BufferJSON: any; initAuthCreds: () => any }): BaileysLike => ({
  makeWASocket: (opts) => new DemoSock(opts),
  fetchLatestWaWebVersion: async () => ({ version: [2, 3000, 1], isLatest: true }),
  fetchLatestBaileysVersion: async () => ({ version: [2, 3000, 1], isLatest: true }),
  initAuthCreds: real.initAuthCreds,
  BufferJSON: real.BufferJSON,
  downloadMediaMessage: async () => Buffer.from('demo'),
});

/** Answers Google / Microsoft token and mail endpoints locally. */
export const demoFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
  if (url.includes('/token')) {
    const google = url.includes('googleapis');
    const email = google ? 'sam.demo@gmail.com' : 'sam.demo@outlook.com';
    const body = String(init?.body ?? '');
    const scope = google
      ? `openid email https://www.googleapis.com/auth/gmail.send${body.includes('code=') && process.env.AAF_DEMO_EXTENDED ? ' https://www.googleapis.com/auth/gmail.modify' : ''}`
      : 'openid email offline_access User.Read Mail.Send Mail.ReadWrite';
    return json({
      access_token: 'demo-access', refresh_token: 'demo-refresh', expires_in: 3600, scope,
      id_token: `x.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.y`,
    });
  }
  if (url.includes('/messages/send')) return json({ id: `demo${Date.now()}` });
  if (url.includes('/sendMail')) return new Response(null, { status: 202 });
  if (url.includes('/messages')) return json({ messages: [], value: [] });
  return json({});
};

/** Completes the sign-in "in the browser" instantly. */
export async function demoOpenExternal(url: string) {
  const u = new URL(url);
  const cb = u.searchParams.get('redirect_uri');
  if (!cb) return;
  const r = new URL(cb);
  r.searchParams.set('code', 'demo-code');
  r.searchParams.set('state', u.searchParams.get('state') ?? '');
  setTimeout(() => { void fetch(r).catch(() => {}); }, 800);
}

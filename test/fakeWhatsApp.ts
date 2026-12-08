// A fake Baileys: a socket we can drive by emitting the same events WhatsApp would.

import { EventEmitter } from 'node:events';
import type { BaileysLike, SockLike, VersionResult } from '../src/main/whatsapp/core.js';
import type { WorkerEvent } from '../src/main/whatsapp/protocol.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const ME_PN = '447700900001@s.whatsapp.net';
export const ME_LID = '99000000000001@lid';

export class FakeSock implements SockLike {
  emitter = new EventEmitter();
  ev = { on: (e: string, cb: (a: any) => void) => { this.emitter.on(e, cb); } };
  user?: { id: string; lid?: string; name?: string };
  sent: { jid: string; content: any }[] = [];
  groups: Record<string, { id: string; subject?: string }> = {};
  ended = false;
  loggedOut = false;
  private n = 0;
  constructor(public opts: any) {}

  emit(event: string, arg: any) { this.emitter.emit(event, arg); }
  open(user = { id: `${ME_PN.split('@')[0]}:3@s.whatsapp.net`, lid: ME_LID, name: 'Test User' }) {
    this.user = user;
    this.opts.auth.creds.me = { id: user.id, lid: user.lid };
    this.opts.auth.creds.registered = true;
    this.emit('connection.update', { connection: 'open' });
  }
  close(statusCode?: number) {
    this.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode } } } });
  }
  async sendMessage(jid: string, content: any) {
    this.sent.push({ jid, content });
    return { key: { id: `SENT${++this.n}`, remoteJid: jid, fromMe: true } };
  }
  async groupFetchAllParticipating() { return this.groups; }
  async onWhatsApp(...jids: string[]) { return jids.map((jid) => ({ jid, exists: !jid.startsWith('000') })); }
  pairingRequests: string[] = [];
  pairingFails = false;
  async requestPairingCode(phone: string) {
    if (this.pairingFails) throw new Error('bad number');
    this.pairingRequests.push(phone);
    // Like Baileys: remembers the number before linking has finished.
    this.opts.auth.creds.pairingCode = 'ABCD1234';
    this.opts.auth.creds.me = { id: `${phone}@s.whatsapp.net`, name: '~' };
    return 'ABCD1234';
  }
  async logout() { this.loggedOut = true; }
  end() { this.ended = true; }
}

export interface FakeEnv {
  baileys: BaileysLike;
  socks: FakeSock[];
  events: WorkerEvent[];
  emit(e: WorkerEvent): void;
  timers: { fn: () => void; ms: number }[];
  runTimers(): Promise<void>;
  versionCalls: string[];
  webVersion: VersionResult | Error;
  downloads: Buffer | Error;
}

export function makeFakeEnv(): FakeEnv {
  const env: FakeEnv = {
    socks: [],
    events: [],
    timers: [],
    versionCalls: [],
    webVersion: { version: [2, 3000, 1], isLatest: true },
    downloads: Buffer.from('fake-file-bytes'),
    emit: (e) => { env.events.push(e); },
    async runTimers() {
      const t = env.timers.splice(0);
      for (const x of t) x.fn();
      await flush();
    },
    baileys: {
      makeWASocket: (opts: any) => { const s = new FakeSock(opts); env.socks.push(s); return s; },
      fetchLatestWaWebVersion: async () => {
        env.versionCalls.push('web');
        if (env.webVersion instanceof Error) throw env.webVersion;
        return env.webVersion;
      },
      fetchLatestBaileysVersion: async () => { env.versionCalls.push('baileys'); return { version: [2, 2999, 9], isLatest: true }; },
      initAuthCreds: () => ({ noiseKey: { private: Buffer.from('k') }, registered: false }),
      BufferJSON: {
        replacer: (_k: string, v: any) => (v?.type === 'Buffer' && Array.isArray(v.data) ? { type: 'Buffer', data: Buffer.from(v.data).toString('base64') } : v),
        reviver: (_k: string, v: any) => (v?.type === 'Buffer' && typeof v.data === 'string' ? Buffer.from(v.data, 'base64') : v),
      },
      downloadMediaMessage: async () => {
        if (env.downloads instanceof Error) throw env.downloads;
        return env.downloads;
      },
    },
  };
  return env;
}

export const flush = () => new Promise((r) => setTimeout(r, 0));

let counter = 0;
export function textMsg(opts: {
  chat: string; text?: string; fromMe?: boolean; participant?: string; participantAlt?: string; remoteJidAlt?: string;
  pushName?: string; ts?: number; id?: string; message?: any;
}) {
  return {
    key: {
      id: opts.id ?? `MSG${++counter}`, remoteJid: opts.chat, fromMe: !!opts.fromMe,
      participant: opts.participant, participantAlt: opts.participantAlt, remoteJidAlt: opts.remoteJidAlt,
    },
    pushName: opts.pushName,
    messageTimestamp: Math.floor((opts.ts ?? Date.now()) / 1000),
    message: opts.message ?? { conversation: opts.text ?? 'hello' },
  };
}

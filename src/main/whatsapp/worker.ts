// Entry point of the WhatsApp worker (an Electron utilityProcess).
// Keeps Baileys out of the main process, so a crash or a reconnect loop
// cannot freeze the window or the tray.

import * as baileys from 'baileys';
import { demoBaileys, isDemo } from '../demo.js';
import { scrubArgs } from '../log.js';
import { WaCore, type BaileysLike } from './core.js';
import type { EventEnvelope, RequestEnvelope, ResponseEnvelope, WorkerEvent } from './protocol.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

const port = (process as any).parentPort as { postMessage(m: unknown): void; on(ev: 'message', cb: (e: { data: any }) => void): void };

function emit(event: WorkerEvent) {
  const env: EventEnvelope = { kind: 'event', event };
  port.postMessage(env);
}

// libsignal prints whole sessions (with private keys) to console.info/warn.
console.info = () => {};
console.log = () => {};
console.debug = () => {};
console.warn = (...a: unknown[]) => emit({ type: 'log', level: 'warn', msg: scrubArgs(a) });
console.error = (...a: unknown[]) => emit({ type: 'log', level: 'error', msg: scrubArgs(a) });

const b: any = baileys;
const impl: BaileysLike = {
  makeWASocket: b.makeWASocket ?? b.default,
  fetchLatestWaWebVersion: b.fetchLatestWaWebVersion,
  fetchLatestBaileysVersion: b.fetchLatestBaileysVersion,
  initAuthCreds: b.initAuthCreds,
  BufferJSON: b.BufferJSON,
  downloadMediaMessage: b.downloadMediaMessage,
  makeAppStateKey: (v: any) => b.proto.Message.AppStateSyncKeyData.fromObject(v),
};

const core = new WaCore({ baileys: isDemo() ? demoBaileys(impl) : impl, emit });

async function handle(env: RequestEnvelope): Promise<unknown> {
  const r = env.req;
  switch (r.method) {
    case 'start': return core.start(r.auth, r.aliases, r.config);
    case 'config': return core.setConfig(r.config);
    case 'send-text': return core.sendText(r.jid, r.text);
    case 'send-file': return core.sendFile(r.jid, r.path, r.fileName, r.mimetype, r.caption);
    case 'check-number': return core.checkNumber(r.phone);
    case 'pair-phone': return core.pairWithPhone(r.phone);
    case 'unlink': return core.unlink();
    case 'stop': return core.stop();
  }
}

port.on('message', async (e) => {
  const env = e.data as RequestEnvelope;
  if (env?.kind !== 'req') return;
  let res: ResponseEnvelope;
  try {
    res = { kind: 'res', id: env.id, ok: true, result: await handle(env) };
  } catch (err) {
    res = { kind: 'res', id: env.id, ok: false, error: (err as Error).message };
  }
  port.postMessage(res);
});

process.on('uncaughtException', (err) => emit({ type: 'log', level: 'error', msg: `Worker error: ${err.message}` }));
process.on('unhandledRejection', (err) => emit({ type: 'log', level: 'error', msg: `Worker rejection: ${(err as Error)?.message ?? 'unknown'}` }));

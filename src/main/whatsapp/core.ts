// The WhatsApp connection: linking, reconnecting, reading messages, sending.
// Runs inside the worker process. Baileys is injected so tests can use a fake socket.

import fs from 'node:fs';
import path from 'node:path';
import type { ChatInfo } from '../../shared/types.js';
import { mediaFileName } from '../digest.js';
import { AliasMap, bareJid, isGroup, isLid, isPn } from './aliases.js';
import { normalize } from './normalize.js';
import type { WorkerConfig, WorkerEvent } from './protocol.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface VersionResult { version: [number, number, number]; isLatest: boolean; error?: unknown }

export interface SockLike {
  ev: { on(event: string, cb: (arg: any) => void): void };
  user?: { id: string; lid?: string; name?: string };
  sendMessage(jid: string, content: any): Promise<any>;
  groupFetchAllParticipating(): Promise<Record<string, { id: string; subject?: string }>>;
  onWhatsApp(...jids: string[]): Promise<{ jid: string; exists: boolean }[] | undefined>;
  logout(): Promise<void>;
  end(err?: Error): void;
  /** Asks WhatsApp for an 8-character code to type on the phone, instead of scanning a QR code. */
  requestPairingCode?(phoneNumber: string): Promise<string>;
  updateMediaMessage?: (m: any) => Promise<any>;
}

export interface BaileysLike {
  makeWASocket(opts: any): SockLike;
  fetchLatestWaWebVersion(): Promise<VersionResult>;
  fetchLatestBaileysVersion(): Promise<VersionResult>;
  initAuthCreds(): any;
  BufferJSON: { replacer: (k: string, v: any) => any; reviver: (k: string, v: any) => any };
  downloadMediaMessage(msg: any, type: 'buffer', opts: any, ctx: any): Promise<Buffer>;
  makeAppStateKey?(value: any): any;
}

export interface CoreOptions {
  baileys: BaileysLike;
  emit(e: WorkerEvent): void;
  /** Injected so tests can run instantly. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  now?: () => number;
}

const BACKOFF_S = [2, 5, 15, 30, 60, 120, 300];
const MAX_QR_CONNECTIONS = 8;
const DAY = 24 * 60 * 60 * 1000;

interface AuthData { creds: any; keys: Record<string, Record<string, any>> }

export class WaCore {
  private sock: SockLike | null = null;
  private auth: AuthData | null = null;
  private aliases: AliasMap;
  private config: WorkerConfig = { mediaDir: '', selected: [], excluded: [], assistantChat: null };
  private selected = new Set<string>();
  private excluded = new Set<string>();
  private names = new Map<string, string>();
  private chats = new Map<string, Pick<ChatInfo, 'id' | 'name' | 'kind' | 'phone' | 'lastMessageAt'>>();
  private sentByUs = new Set<string>();
  private attempt = 0;
  private qrConnections = 0;
  /** Digits of the phone number to link with a code instead of a QR, or null for QR. */
  private pairPhone: string | null = null;
  private pairRequestedGen = -1;
  private stopped = true;
  private generation = 0;
  private reconnectTimer: unknown = null;
  private saveTimer: unknown = null;
  private chatsTimer: unknown = null;
  private setTimer: (fn: () => void, ms: number) => unknown;
  private clearTimer: (t: unknown) => void;
  private now: () => number;

  constructor(private o: CoreOptions) {
    this.setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = o.clearTimer ?? ((t) => clearTimeout(t as NodeJS.Timeout));
    this.now = o.now ?? Date.now;
    this.aliases = new AliasMap({ lidToPn: {} }, (lid, pn) => this.onAlias(lid, pn));
  }

  // ---------- lifecycle ----------

  async start(auth: string | null, aliases: Record<string, string>, config: WorkerConfig) {
    this.aliases.data.lidToPn = { ...aliases };
    this.setConfig(config);
    this.auth = auth ? JSON.parse(auth, this.o.baileys.BufferJSON.reviver) : { creds: this.o.baileys.initAuthCreds(), keys: {} };
    this.stopped = false;
    this.attempt = 0;
    this.qrConnections = 0;
    this.pairPhone = null;
    await this.connect();
  }

  /**
   * Switches linking between "type a code on the phone" (phone number given) and
   * "scan a QR code" (null). Starts a fresh connection so the new mode applies at once.
   */
  async pairWithPhone(phone: string | null) {
    if (this.registered) throw new Error('WhatsApp is already linked');
    this.pairPhone = phone ? phone.replace(/[^\d]/g, '') : null;
    this.o.emit({ type: 'pairing-code', code: null });
    this.auth ??= { creds: this.o.baileys.initAuthCreds(), keys: {} };
    if (this.reconnectTimer) this.clearTimer(this.reconnectTimer);
    this.reconnectTimer = null;
    const old = this.sock;
    this.sock = null;
    this.stopped = false;
    this.attempt = 0;
    this.qrConnections = 0;
    const started = this.connect(); // moves to a new generation, so the old socket is ignored
    try { old?.end(); } catch { /* ignore */ }
    await started;
  }

  setConfig(config: WorkerConfig) {
    this.config = config;
    this.selected = new Set(config.selected);
    this.excluded = new Set(config.excluded);
  }

  stop() {
    this.stopped = true;
    this.generation++;
    if (this.reconnectTimer) this.clearTimer(this.reconnectTimer);
    this.reconnectTimer = null;
    this.flushAuth();
    try { this.sock?.end(); } catch { /* ignore */ }
    this.sock = null;
  }

  async unlink() {
    try { await this.sock?.logout(); } catch { /* may already be gone */ }
    this.stop();
    this.auth = null;
    this.o.emit({ type: 'unlinked' });
    this.o.emit({ type: 'link', state: 'unlinked' });
  }

  private get registered() {
    const c = this.auth?.creds;
    // Asking for a pairing code fills in creds.me before linking has finished.
    return !!(c?.registered || (c?.me?.id && !c.pairingCode));
  }

  private log(level: 'info' | 'warn' | 'error', msg: string) {
    this.o.emit({ type: 'log', level, msg });
  }

  /** Always look up the current WhatsApp Web version. A stale one causes endless error 405. */
  async pickVersion(): Promise<[number, number, number] | undefined> {
    try {
      const r = await this.o.baileys.fetchLatestWaWebVersion();
      if (r.isLatest && !r.error) return r.version;
      this.log('warn', 'Could not fetch the latest WhatsApp Web version; trying the Baileys version list');
    } catch {
      this.log('warn', 'WhatsApp Web version lookup threw; trying the Baileys version list');
    }
    try {
      const r = await this.o.baileys.fetchLatestBaileysVersion();
      if (!r.isLatest) this.log('warn', 'Using the bundled WhatsApp version; it may be out of date');
      return r.version;
    } catch {
      return undefined;
    }
  }

  private async connect() {
    if (this.stopped) return;
    const gen = ++this.generation;
    this.o.emit({ type: 'link', state: this.registered ? (this.attempt ? 'reconnecting' : 'connecting') : 'linking' });
    const version = await this.pickVersion();
    if (this.stopped || gen !== this.generation) return;

    const auth = this.auth!;
    if (!this.registered && auth.creds.me) {
      // Left over from an unfinished pairing code; a new connection needs a clean start.
      delete auth.creds.me;
      delete auth.creds.pairingCode;
    }
    const keys = {
      get: async (type: string, ids: string[]) => {
        const out: Record<string, any> = {};
        for (const id of ids) {
          let v = auth.keys[type]?.[id];
          if (v && type === 'app-state-sync-key' && this.o.baileys.makeAppStateKey) v = this.o.baileys.makeAppStateKey(v);
          if (v !== undefined) out[id] = v;
        }
        return out;
      },
      set: async (data: Record<string, Record<string, any>>) => {
        for (const [type, entries] of Object.entries(data)) {
          auth.keys[type] ??= {};
          for (const [id, v] of Object.entries(entries)) {
            if (v === null || v === undefined) delete auth.keys[type][id];
            else auth.keys[type][id] = v;
          }
        }
        this.saveAuthSoon();
      },
    };

    const sock = this.o.baileys.makeWASocket({
      version,
      auth: { creds: auth.creds, keys },
      logger: makeQuietLogger((level, msg) => this.log(level, msg)),
      // WhatsApp shows this name under Linked devices. QR linking accepts our own name, but
      // linking with a phone-number code rejects anything that isn't a real OS and browser
      // ("Couldn't link device" on the phone), so that path uses a standard one.
      browser: this.pairPhone && !this.registered ? ['Windows', 'Chrome', '10.0.22631'] : ['AI Assistant Forwarder', 'Desktop', '1.0'],
      markOnlineOnConnect: false,
      syncFullHistory: false,
      printQRInTerminal: false,
      getMessage: async () => undefined,
    });
    this.sock = sock;
    const live = () => gen === this.generation && !this.stopped;

    sock.ev.on('creds.update', (u: any) => {
      Object.assign(auth.creds, u);
      this.saveAuthSoon();
    });
    sock.ev.on('connection.update', (u: any) => { if (live()) this.onConnectionUpdate(u); });
    sock.ev.on('messages.upsert', (u: any) => { if (live()) void this.onUpsert(u); });
    sock.ev.on('messaging-history.set', (h: any) => { if (live()) this.onHistory(h); });
    sock.ev.on('lid-mapping.update', (m: any) => { if (live()) this.aliases.add(m?.lid, m?.pn); });
    sock.ev.on('contacts.upsert', (c: any[]) => { if (live()) this.onContacts(c); });
    sock.ev.on('contacts.update', (c: any[]) => { if (live()) this.onContacts(c); });
    sock.ev.on('chats.upsert', (c: any[]) => { if (live()) this.onChats(c); });
    sock.ev.on('groups.update', (g: any[]) => {
      if (!live()) return;
      for (const x of g ?? []) if (x?.id && x.subject) this.noteChat(x.id, x.subject);
    });
  }

  private onConnectionUpdate(u: any) {
    if (u.qr) {
      this.qrConnections = Math.max(this.qrConnections, 1);
      this.o.emit({ type: 'qr', qr: u.qr });
      if (this.pairPhone && this.pairRequestedGen !== this.generation) void this.requestCode();
    }
    if (u.connection === 'open') {
      this.attempt = 0;
      this.qrConnections = 0;
      this.pairPhone = null;
      this.o.emit({ type: 'qr', qr: null });
      this.o.emit({ type: 'pairing-code', code: null });
      this.o.emit({ type: 'link', state: 'connected' });
      const me = this.sock?.user;
      if (me) {
        const pn = bareJid(me.id);
        if (me.lid) this.aliases.add(me.lid, pn);
        this.o.emit({ type: 'me', name: me.name, phone: isPn(pn) ? `+${pn.split('@')[0]}` : undefined });
      }
      this.saveAuthSoon();
      void this.loadGroups();
      return;
    }
    if (u.connection !== 'close') return;

    const code: number | undefined = u.lastDisconnect?.error?.output?.statusCode;
    this.sock = null;

    if (code === 401) {
      // The user removed this device on their phone, or WhatsApp logged us out.
      this.log('warn', 'WhatsApp logged this computer out (401)');
      this.stopped = true;
      this.auth = null;
      this.o.emit({ type: 'unlinked' });
      this.o.emit({ type: 'link', state: 'unlinked', code });
      return;
    }

    if (!this.registered) {
      // Still waiting for the QR code to be scanned. Codes expire with 408 every
      // few minutes; that is not a disconnect and is not logged as one.
      this.qrConnections++;
      if (this.qrConnections > MAX_QR_CONNECTIONS) {
        this.stopped = true;
        this.o.emit({ type: 'qr', qr: null });
        this.o.emit({ type: 'pairing-code', code: null });
        this.o.emit({ type: 'link', state: 'unlinked', detail: 'qr-idle' });
        return;
      }
      this.schedule(code === 408 ? 0 : 2000);
      return;
    }

    if (code === 515) {
      // Normal right after linking: WhatsApp asks for a restart.
      this.schedule(0);
      return;
    }

    const delay = BACKOFF_S[Math.min(this.attempt, BACKOFF_S.length - 1)] * 1000;
    this.attempt++;
    this.log('warn', `WhatsApp disconnected (code ${code ?? 'unknown'}); retry ${this.attempt} in ${delay / 1000}s`);
    this.o.emit({ type: 'link', state: 'reconnecting', code });
    this.schedule(delay);
  }

  /** One code per connection; WhatsApp replaces the connection every few minutes, so the code changes too. */
  private async requestCode() {
    const gen = this.generation;
    const sock = this.sock;
    const phone = this.pairPhone;
    if (!sock?.requestPairingCode || !phone) return;
    this.pairRequestedGen = gen;
    try {
      const code = await sock.requestPairingCode(phone);
      if (gen === this.generation && !this.stopped) this.o.emit({ type: 'pairing-code', code });
    } catch (e) {
      this.log('warn', `Could not get a pairing code: ${(e as Error).message}`);
      if (gen === this.generation) this.o.emit({ type: 'pairing-code', code: null, error: 'WhatsApp did not give a code. Check the phone number and try again.' });
    }
  }

  private schedule(ms: number) {
    if (this.reconnectTimer) this.clearTimer(this.reconnectTimer);
    this.reconnectTimer = this.setTimer(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, ms);
  }

  private saveAuthSoon() {
    if (this.saveTimer) return;
    this.saveTimer = this.setTimer(() => {
      this.saveTimer = null;
      this.flushAuth();
    }, 500);
  }

  private flushAuth() {
    if (this.saveTimer) { this.clearTimer(this.saveTimer); this.saveTimer = null; }
    if (!this.auth) return;
    this.o.emit({ type: 'auth-save', data: JSON.stringify(this.auth, this.o.baileys.BufferJSON.replacer) });
  }

  // ---------- identity helpers ----------

  private myForms(): Set<string> {
    const me = this.sock?.user ?? this.auth?.creds?.me;
    const out = new Set<string>();
    if (me?.id) for (const f of this.aliases.forms(me.id)) out.add(f);
    if (me?.lid) for (const f of this.aliases.forms(me.lid)) out.add(f);
    return out;
  }

  private isForbiddenChat(jid: string) {
    return jid === 'status@broadcast' || jid.endsWith('@broadcast') || jid.endsWith('@newsletter');
  }

  private onAlias(lid: string, pn: string) {
    const existing = this.chats.get(lid);
    if (existing) {
      this.chats.delete(lid);
      const cur = this.chats.get(pn);
      this.chats.set(pn, { ...existing, ...cur, id: pn, phone: `+${pn.split('@')[0]}`, name: cur?.name || existing.name });
      this.emitChatsSoon();
    }
    const name = this.names.get(lid);
    if (name && !this.names.has(pn)) this.names.set(pn, name);
    this.o.emit({ type: 'alias', lid, pn });
  }

  private nameOf = (jid: string): string | undefined => {
    const c = this.aliases.canonical(jid);
    if (this.myForms().has(c)) return 'You';
    return this.names.get(c) ?? this.names.get(bareJid(jid)) ?? (isPn(c) ? `+${c.split('@')[0]}` : undefined);
  };

  private noteChat(rawJid: string, name?: string, ts?: number) {
    const jid = this.aliases.canonical(rawJid);
    if (this.isForbiddenChat(jid) || this.myForms().has(jid)) return;
    if (!isGroup(jid) && !isPn(jid) && !isLid(jid)) return;
    if (name) this.names.set(jid, name);
    const cur = this.chats.get(jid);
    const next = {
      id: jid,
      kind: isGroup(jid) ? 'group' as const : 'direct' as const,
      name: name || cur?.name || this.names.get(jid) || (isPn(jid) ? `+${jid.split('@')[0]}` : 'Unknown contact'),
      phone: isPn(jid) ? `+${jid.split('@')[0]}` : undefined,
      lastMessageAt: Math.max(cur?.lastMessageAt ?? 0, ts ?? 0) || undefined,
    };
    if (!cur || cur.name !== next.name || cur.lastMessageAt !== next.lastMessageAt) {
      this.chats.set(jid, next);
      this.emitChatsSoon();
    }
  }

  private emitChatsSoon() {
    if (this.chatsTimer) return;
    this.chatsTimer = this.setTimer(() => {
      this.chatsTimer = null;
      this.o.emit({ type: 'chats', chats: [...this.chats.values()] });
    }, 1000);
  }

  private async loadGroups() {
    try {
      const groups = await this.sock?.groupFetchAllParticipating();
      for (const g of Object.values(groups ?? {})) this.noteChat(g.id, g.subject);
    } catch {
      this.log('warn', 'Could not load the group list');
    }
  }

  private onContacts(list: any[]) {
    for (const c of list ?? []) {
      if (!c?.id) continue;
      this.aliases.add(c.id, c.lid);
      this.aliases.add(c.id, c.phoneNumber);
      this.aliases.add(c.lid, c.phoneNumber);
      const name = c.name || c.notify || c.verifiedName;
      if (name) {
        const jid = this.aliases.canonical(c.id);
        this.names.set(jid, name);
        if (this.chats.has(jid)) this.noteChat(jid, name);
      }
    }
  }

  private onChats(list: any[]) {
    for (const c of list ?? []) {
      if (!c?.id) continue;
      const ts = Number(c.conversationTimestamp?.low ?? c.conversationTimestamp ?? 0) * 1000 || undefined;
      this.noteChat(c.id, c.name || c.subject || undefined, ts);
    }
  }

  private onHistory(h: any) {
    for (const m of h?.lidPnMappings ?? []) this.aliases.add(m.lid, m.pn);
    this.onContacts(h?.contacts ?? []);
    this.onChats(h?.chats ?? []);
    for (const msg of h?.messages ?? []) {
      this.aliases.add(msg?.key?.remoteJid, msg?.key?.remoteJidAlt);
      this.aliases.add(msg?.key?.participant, msg?.key?.participantAlt);
    }
    // History messages are not forwarded: only new ones (notify / append) are.
  }

  // ---------- incoming messages ----------

  private async onUpsert(u: { messages: any[]; type: string }) {
    if (u.type !== 'notify' && u.type !== 'append') return;
    for (const msg of u.messages ?? []) {
      try {
        await this.onMessage(msg, u.type);
      } catch (e) {
        this.log('error', `Could not read a message: ${(e as Error).message}`);
      }
    }
  }

  private async onMessage(msg: any, upsertType: string) {
    const key = msg?.key;
    const remote: string | undefined = key?.remoteJid;
    if (!remote || this.isForbiddenChat(remote)) return;
    this.aliases.add(remote, key.remoteJidAlt);
    this.aliases.add(key.participant, key.participantAlt);

    const chatId = this.aliases.canonical(remote);
    const ts = Number(msg.messageTimestamp?.low ?? msg.messageTimestamp ?? 0) * 1000;
    const text = plainText(msg.message);

    if (key.id && this.sentByUs.has(key.id)) return;

    // The user's own "Message yourself" chat: never forwarded; used for YES/NO replies.
    if (this.myForms().has(chatId)) {
      if (key.fromMe && text && upsertType === 'notify') this.o.emit({ type: 'self-message', text, timestamp: ts, msgId: key.id });
      return;
    }

    // The assistant's own chat: never forwarded; may carry send-as-me commands.
    if (this.config.assistantChat && chatId === this.config.assistantChat) {
      if (!key.fromMe && text) this.o.emit({ type: 'assistant-message', text, timestamp: ts, msgId: key.id });
      return;
    }
    if (this.excluded.has(chatId)) return;

    const group = isGroup(chatId);
    if (!group && !key.fromMe && msg.pushName && !this.names.has(chatId)) this.names.set(chatId, msg.pushName);
    this.noteChat(chatId, undefined, ts);

    if (!this.selected.has(chatId)) return;
    if (this.now() - ts > DAY) return;

    const senderRaw = key.fromMe ? (this.sock?.user?.id ?? '') : group ? (key.participant ?? '') : remote;
    const senderId = senderRaw ? this.aliases.canonical(senderRaw) : '';
    if (group && !key.fromMe && msg.pushName && senderId && !this.names.has(senderId)) this.names.set(senderId, msg.pushName);
    const senderName = key.fromMe ? 'You' : (this.nameOf(senderId) ?? msg.pushName ?? 'Someone');
    const chat = this.chats.get(chatId);

    const n = normalize(msg, {
      chatId, chatName: chat?.name ?? this.nameOf(chatId) ?? chatId, chatKind: group ? 'group' : 'direct',
      senderId, senderName, nameOf: this.nameOf,
    });
    if (!n) return;

    if (n.item.media && n.mediaExt) {
      const m = n.item.media;
      m.fileName = mediaFileName({
        timestamp: n.item.timestamp, chatName: n.item.chatName, senderName: n.item.senderName,
        kind: m.kind, ext: n.mediaExt, original: m.fileName || undefined, timeZone: this.config.timeZone,
      });
      try {
        const buf = await this.o.baileys.downloadMediaMessage(msg, 'buffer', {}, {
          logger: makeQuietLogger(() => {}), reuploadRequest: this.sock?.updateMediaMessage,
        });
        fs.mkdirSync(this.config.mediaDir, { recursive: true });
        const file = path.join(this.config.mediaDir, `${key.id}-${m.fileName}`.slice(0, 200));
        fs.writeFileSync(file, buf);
        m.path = file;
        m.size = buf.length;
      } catch (e) {
        m.error = 'download failed';
        this.log('warn', `Media download failed: ${(e as Error).message}`);
      }
    }
    this.o.emit({ type: 'item', item: n.item });
  }

  // ---------- sending ----------

  private requireSock() {
    if (!this.sock) throw new Error('WhatsApp is not connected');
    return this.sock;
  }

  async sendText(jid: string, text: string) {
    const r = await this.requireSock().sendMessage(jid, { text });
    if (r?.key?.id) this.sentByUs.add(r.key.id);
    return r?.key?.id as string | undefined;
  }

  async sendFile(jid: string, file: string, fileName: string, mimetype: string, caption?: string) {
    const r = await this.requireSock().sendMessage(jid, { document: fs.readFileSync(file), fileName, mimetype, caption });
    if (r?.key?.id) this.sentByUs.add(r.key.id);
    return r?.key?.id as string | undefined;
  }

  async checkNumber(phone: string) {
    const digits = phone.replace(/[^\d]/g, '');
    if (digits.length < 7) return { exists: false, jid: null };
    const res = await this.requireSock().onWhatsApp(`${digits}@s.whatsapp.net`);
    const hit = res?.find((r) => r.exists);
    if (!hit) return { exists: false, jid: null };
    const jid = this.aliases.canonical(hit.jid);
    this.noteChat(jid);
    return { exists: true, jid };
  }
}

/** Text of a message, for commands ("YES 3") and assistant replies. */
export function plainText(message: any): string {
  if (!message) return '';
  const m = message.ephemeralMessage?.message ?? message;
  return (m.conversation ?? m.extendedTextMessage?.text ?? '').toString();
}

/**
 * A pino-compatible logger that keeps only plain message strings. Baileys
 * passes objects that can contain keys; those are never written.
 */
export function makeQuietLogger(sink: (level: 'warn' | 'error', msg: string) => void): any {
  const pick = (a: unknown, b: unknown) => (typeof b === 'string' ? b : typeof a === 'string' ? a : '');
  const logger: any = {
    level: 'warn',
    child: () => logger,
    trace: () => {}, debug: () => {}, info: () => {},
    warn: (a: unknown, b?: unknown) => { const s = pick(a, b); if (s) sink('warn', s); },
    error: (a: unknown, b?: unknown) => { const s = pick(a, b); if (s) sink('error', s); },
    fatal: (a: unknown, b?: unknown) => { const s = pick(a, b); if (s) sink('error', s); },
  };
  return logger;
}

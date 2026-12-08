// The app's core, independent of Electron windows so it can be tested.
// Wires WhatsApp, the queue, digests, the chosen assistant, send-as-me and health.

import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type { ActivityEntry, AppState, ChatInfo, ForwardItem, HealthState, SendMode, Settings } from '../shared/types.js';
import { DEFAULT_SETTINGS } from '../shared/types.js';
import { ADAPTERS, adapterFor } from './adapters/index.js';
import type { AdapterContext, AssistantAdapter } from './adapters/types.js';
import { buildDigest, MAX_ABOUT_ME, MAX_CHAT_NOTE, type DigestOptions } from './digest.js';
import { emptyHealth, HealthMonitor, type AlertKind } from './health.js';
import { nullLogger, type Logger } from './log.js';
import { emptyQueue, MessageQueue, type QueueData } from './queue.js';
import { emptySendAsMe, parseCommands, SendAsMe, type SendAsMeData } from './sendAsMe.js';
import { JsonFile, SecretStore, type Cipher } from './store.js';
import { GmailTransport } from './transports/gmail.js';
import { GraphTransport } from './transports/graph.js';
import type { EmailTransport } from './transports/mail.js';
import { hasExtended, NeedsSignIn, OAuthManager, type OAuthClientConfig } from './transports/oauth.js';
import { WhatsAppClient, type WorkerHandle } from './whatsapp/client.js';
import type { WorkerConfig, WorkerEvent } from './whatsapp/protocol.js';

const WA_SECRET = 'whatsapp-login';
const REPLY_POLL_MS = 60_000;

interface StateFile {
  chats: Record<string, ChatInfo>;
  aliases: Record<string, string>;
  health: HealthState;
  activity: ActivityEntry[];
  processedMail: Record<string, number>;
  lastMailPoll: number;
  me: AppState['me'];
}

export interface EngineDeps {
  dataDir: string;
  cipher: Cipher;
  oauthConfig: OAuthClientConfig;
  openExternal(url: string): void | Promise<void>;
  desktopNotify(title: string, body: string): void;
  spawnWorker(): WorkerHandle;
  log?: Logger;
  fetchImpl?: typeof fetch;
  now?: () => number;
  version?: string;
}

export class Engine extends EventEmitter {
  readonly log: Logger;
  readonly oauth: OAuthManager;
  readonly wa: WhatsAppClient;
  private settingsFile: JsonFile<Settings>;
  private stateFile: JsonFile<StateFile>;
  private queueFile: JsonFile<QueueData>;
  private samFile: JsonFile<SendAsMeData>;
  private secrets: SecretStore;
  settings: Settings;
  private st: StateFile;
  private queue: MessageQueue;
  readonly sam: SendAsMe;
  readonly health: HealthMonitor;
  private qr: string | null = null;
  private pairing: AppState['pairing'] = { code: null };
  private digestTimer: NodeJS.Timeout | null = null;
  private tickTimer: NodeJS.Timeout | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  nextDigestAt: number | null = null;
  private delivering = false;
  update: AppState['update'] = { status: 'idle' };
  private now: () => number;
  readonly mediaDir: string;

  constructor(private d: EngineDeps) {
    super();
    this.log = d.log ?? nullLogger;
    this.now = d.now ?? Date.now;
    const dir = d.dataDir;
    this.mediaDir = path.join(dir, 'media');
    this.secrets = new SecretStore(path.join(dir, 'secrets'), d.cipher);
    this.oauth = new OAuthManager(d.oauthConfig, this.secrets, d.openExternal, d.fetchImpl);

    this.settingsFile = new JsonFile(path.join(dir, 'settings.json'), () => structuredClone(DEFAULT_SETTINGS));
    this.stateFile = new JsonFile<StateFile>(path.join(dir, 'state.json'), () => ({
      chats: {}, aliases: {}, health: emptyHealth(), activity: [], processedMail: {}, lastMailPoll: 0, me: null,
    }));
    this.queueFile = new JsonFile(path.join(dir, 'queue.json'), emptyQueue);
    this.samFile = new JsonFile(path.join(dir, 'send-as-me.json'), emptySendAsMe);

    const loaded = this.settingsFile.load();
    this.settings = { ...structuredClone(DEFAULT_SETTINGS), ...loaded, email: { ...DEFAULT_SETTINGS.email, ...loaded.email }, sendAsMe: { ...DEFAULT_SETTINGS.sendAsMe, ...loaded.sendAsMe } };
    this.st = this.stateFile.load();
    this.queue = new MessageQueue(this.queueFile.load(), this.now);

    this.health = new HealthMonitor(this.st.health, {
      active: () => this.settings.setupComplete,
      alert: (k, t) => this.alert(k, t),
      onChange: () => this.changed(),
      now: this.now,
    });
    // The worker is not running yet; never trust the saved "connected".
    // init() sets the real value once the saved logins are decrypted.
    this.st.health.link = 'connecting';
    // Time while the app was not running is not an outage it could have reported;
    // start the 30-minute clock now (an outage already reported stays reported).
    if (!this.st.health.outageReported) this.st.health.downSince = this.now();

    this.sam = new SendAsMe(this.samFile.load(), {
      settings: () => this.settings,
      chats: () => Object.values(this.st.chats),
      resolvePhone: async (p) => (await this.wa.request<{ jid: string | null }>({ method: 'check-number', phone: p })).jid,
      send: async (jid, text) => { await this.wa.request({ method: 'send-text', jid, text }); },
      notifySelf: (text) => this.sendToSelf(text),
      replyToAssistant: (text) => this.replyToAssistant(text),
      onChange: () => this.changed(),
      activity: (t) => this.activity('send', t),
      now: this.now,
    });

    this.wa = new WhatsAppClient(d.spawnWorker);
    this.wa.onEvent((e) => { void this.onWorkerEvent(e); });
  }

  // ---------- lifecycle ----------

  private initDone: Promise<void> | null = null;

  /** Decrypts the saved logins. Call (and await) before anything else. */
  init(): Promise<void> {
    this.initDone ??= this.secrets.load().then(() => {
      this.st.health.link = this.secrets.get(WA_SECRET) ? 'connecting' : 'unlinked';
      this.emit('state');
    });
    return this.initDone;
  }

  async start() {
    await this.init();
    this.cleanMediaCache();
    if (this.secrets.get(WA_SECRET)) void this.startWhatsApp();
    this.scheduleDigest();
    this.tickTimer = setInterval(() => {
      void this.health.tick();
      this.sam.expire();
    }, 60_000);
    this.pollTimer = setInterval(() => { void this.pollReplies(); }, REPLY_POLL_MS);
  }

  async stop() {
    for (const t of [this.digestTimer]) if (t) clearTimeout(t);
    for (const t of [this.tickTimer, this.pollTimer]) if (t) clearInterval(t);
    this.flush();
    await this.wa.shutdown();
    await this.secrets.flush();
  }

  flush() {
    this.settingsFile.save(this.settings);
    this.stateFile.save(this.st);
    this.queueFile.save(this.queue.data);
    this.samFile.save(this.sam.data);
  }

  private changed() {
    this.stateFile.saveSoon(() => this.st);
    this.samFile.saveSoon(() => this.sam.data);
    this.emit('state');
  }

  get adapter(): AssistantAdapter | null {
    return adapterFor(this.settings.assistantId);
  }

  private workerConfig(): WorkerConfig {
    const a = this.adapter;
    return {
      mediaDir: this.mediaDir,
      selected: Object.values(this.st.chats).filter((c) => c.selected).map((c) => c.id),
      excluded: ADAPTERS.map((x) => x.whatsappJid).filter((j): j is string => !!j),
      assistantChat: a?.whatsappJid ?? null,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
  }

  private pushConfig() {
    void this.wa.request({ method: 'config', config: this.workerConfig() }).catch(() => {});
  }

  async startWhatsApp() {
    const req = () => ({ method: 'start' as const, auth: this.secrets.get(WA_SECRET), aliases: this.st.aliases, config: this.workerConfig() });
    this.wa.lastStart = req;
    this.pairing = { code: null };
    try {
      await this.wa.request(req(), 120_000);
    } catch (e) {
      this.log.error(`Could not start WhatsApp: ${(e as Error).message}`);
    }
  }

  /**
   * Link by typing a code on the phone instead of scanning. `phone` is the user's own
   * number with country code; null goes back to the QR code.
   */
  async linkWithPhone(phone: string | null): Promise<{ ok: boolean; error?: string }> {
    let digits: string | null = null;
    if (phone !== null) {
      const raw = phone.trim();
      digits = raw.replace(/[^\d]/g, '');
      if (raw.startsWith('00')) digits = digits.slice(2); // 00 is the international prefix, like +
      else if (raw.startsWith('0')) {
        return { ok: false, error: 'Start with your country code, for example +972 for Israel or +44 for the UK, and leave out the first 0.' };
      }
      if (digits.length < 8 || digits.length > 15) return { ok: false, error: 'Type your full WhatsApp number with the country code, for example +972 54 123 4567.' };
    }
    if (this.st.health.link === 'connected') return { ok: false, error: 'WhatsApp is already linked.' };
    this.pairing = { code: null, phone: digits ?? undefined };
    this.emit('state');
    try {
      await this.wa.request({ method: 'pair-phone', phone: digits }, 120_000);
      return { ok: true };
    } catch (e) {
      this.log.error(`Could not switch how WhatsApp is linked: ${(e as Error).message}`);
      return { ok: false, error: 'Could not reach WhatsApp. Check the internet connection and try again.' };
    }
  }

  async unlinkWhatsApp() {
    try { await this.wa.request({ method: 'unlink' }, 15_000); } catch { /* worker may be down */ }
    void this.secrets.delete(WA_SECRET);
    this.st.me = null;
    await this.health.setLink('unlinked');
    this.changed();
  }

  // ---------- worker events ----------

  private async onWorkerEvent(e: WorkerEvent) {
    switch (e.type) {
      case 'log':
        this.log[e.level](`[whatsapp] ${e.msg}`);
        return;
      case 'qr':
        this.qr = e.qr;
        this.emit('state');
        return;
      case 'pairing-code':
        this.pairing = { ...this.pairing, code: e.code, error: e.error };
        this.emit('state');
        return;
      case 'link':
        if (e.state === 'unlinked' && e.detail === 'qr-idle') this.qr = null;
        if (e.state === 'connected') this.pairing = { code: null };
        if (e.state === 'unlinked') this.pairing = { ...this.pairing, code: null }; // keeps the number for "Get a new code"
        await this.health.setLink(e.state, e.code ? `code ${e.code}` : undefined);
        if (e.state === 'connected' && this.settings.setupStep === 'whatsapp') this.emit('linked');
        this.emit('state');
        return;
      case 'me':
        this.st.me = { name: e.name, phone: e.phone };
        this.changed();
        return;
      case 'unlinked':
        void this.secrets.delete(WA_SECRET);
        this.activity('alert', 'WhatsApp was unlinked from this computer.');
        return;
      case 'auth-save':
        this.secrets.set(WA_SECRET, e.data).catch((err) => this.log.error(`Could not save the WhatsApp login: ${(err as Error).message}`));
        return;
      case 'alias':
        this.onAlias(e.lid, e.pn);
        return;
      case 'chats':
        this.mergeChats(e.chats);
        return;
      case 'item':
        this.onItem(e.item);
        return;
      case 'self-message': {
        const reply = await this.sam.handleSelfMessage(e.text, e.timestamp);
        if (reply) await this.sendToSelf(reply).catch(() => {});
        return;
      }
      case 'assistant-message': {
        const src = this.adapter?.replySource(this.settings);
        if (src?.kind !== 'whatsapp') return;
        for (const cmd of parseCommands(e.text)) await this.sam.handleCommand(cmd, e.timestamp, 'whatsapp');
        return;
      }
    }
  }

  private onAlias(lid: string, pn: string) {
    this.st.aliases[lid] = pn;
    const old = this.st.chats[lid];
    if (old) {
      const cur = this.st.chats[pn];
      this.st.chats[pn] = {
        ...old, ...cur, id: pn, phone: `+${pn.split('@')[0]}`,
        selected: !!(old.selected || cur?.selected),
        sendMode: cur?.sendMode && cur.sendMode !== 'off' ? cur.sendMode : old.sendMode,
        name: cur?.name ?? old.name,
        note: cur?.note || old.note,
      };
      delete this.st.chats[lid];
      this.queue.renameChat(lid, pn);
      this.pushConfig();
    }
    this.changed();
  }

  private mergeChats(list: Pick<ChatInfo, 'id' | 'name' | 'kind' | 'phone' | 'lastMessageAt'>[]) {
    for (const c of list) {
      const cur = this.st.chats[c.id];
      this.st.chats[c.id] = {
        ...(cur ?? { selected: false, sendMode: 'off' as const }), ...c,
        name: c.name || cur?.name || c.id,
        lastMessageAt: Math.max(cur?.lastMessageAt ?? 0, c.lastMessageAt ?? 0) || undefined,
      };
    }
    this.changed();
  }

  private onItem(item: ForwardItem) {
    const chat = this.st.chats[item.chatId];
    if (!chat?.selected) return;
    if (this.queue.add(item)) {
      this.queueFile.saveSoon(() => this.queue.data, 200);
      this.emit('state');
    }
  }

  // ---------- digests ----------

  scheduleDigest() {
    if (this.digestTimer) clearTimeout(this.digestTimer);
    const ms = Math.max(1, this.settings.digestIntervalMin) * 60_000;
    this.nextDigestAt = this.now() + ms;
    this.digestTimer = setTimeout(() => {
      void this.deliverDigest().finally(() => this.scheduleDigest());
    }, ms);
    this.emit('state');
  }

  private ctx(): AdapterContext {
    return { settings: this.settings, email: () => this.emailTransport(), whatsapp: this.wa };
  }

  emailTransport(): EmailTransport {
    const t = this.oauth.tokens();
    if (!t) throw new NeedsSignIn('You are not signed in to email yet');
    const token = () => this.oauth.accessToken();
    if (t.provider === 'google') return new GmailTransport(t.email, token, () => hasExtended(this.oauth.tokens() ?? t), this.d.fetchImpl);
    return new GraphTransport(t.email, token, this.d.fetchImpl);
  }

  /** Sends what is queued. `force` ignores pause (used by "Send now"). */
  async deliverDigest(force = false): Promise<{ sent: number } | { error: string }> {
    if (this.delivering) return { error: 'A digest is already being sent' };
    if (!this.settings.setupComplete && !force) return { sent: 0 };
    if (this.settings.paused && !force) return { sent: 0 };
    const adapter = this.adapter;
    if (!adapter || adapter.info.status !== 'available') return { error: 'No assistant is connected' };
    const problem = adapter.validate(this.settings.assistantFields);
    if (problem) return { error: problem };
    const items = this.queue.peek();
    if (!items.length) return { sent: 0 };

    this.delivering = true;
    try {
      const digest = buildDigest(items, { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...this.digestContext() });
      await adapter.deliver(digest, this.ctx());
      this.queue.ack(digest.itemKeys);
      this.queueFile.save(this.queue.data);
      for (const i of items) if (i.media?.path) fs.rm(i.media.path, { force: true }, () => {});
      this.activity('digest', `Sent ${digest.messageCount} message${digest.messageCount === 1 ? '' : 's'} from ${digest.chatCount} chat${digest.chatCount === 1 ? '' : 's'} to ${adapter.info.name}.`);
      return { sent: digest.messageCount };
    } catch (e) {
      const msg = (e as Error).message;
      this.log.error(`Digest failed: ${msg}`);
      this.activity('error', `Could not send the digest: ${msg}. It will be tried again.`);
      return { error: msg };
    } finally {
      this.delivering = false;
      this.emit('state');
    }
  }

  async sendTest(): Promise<{ ok: boolean; error?: string }> {
    const adapter = this.adapter;
    if (!adapter) return { ok: false, error: 'Choose an assistant first' };
    const now = this.now();
    const sample: ForwardItem[] = [
      { key: `test|${now}|1`, msgId: 't1', chatId: 'test@g.us', chatName: 'Test chat', chatKind: 'group', senderName: 'AI Assistant Forwarder', fromMe: false, timestamp: now - 60_000, kind: 'text', text: 'This is a test message. If you can read it, forwarding works.' },
      { key: `test|${now}|2`, msgId: 't2', chatId: 'test@g.us', chatName: 'Test chat', chatKind: 'group', senderName: 'AI Assistant Forwarder', fromMe: false, timestamp: now, kind: 'location', location: { lat: 51.50072, lng: -0.12462, name: 'Example place' } },
    ];
    try {
      await adapter.deliver(buildDigest(sample, { test: true, ...this.digestContext() }), this.ctx());
      this.activity('test', `Sent a test to ${adapter.info.name}.`);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  private cleanMediaCache() {
    const keep = new Set(this.queue.data.pending.map((i) => i.media?.path).filter(Boolean));
    try {
      for (const f of fs.readdirSync(this.mediaDir)) {
        const p = path.join(this.mediaDir, f);
        if (!keep.has(p)) fs.rmSync(p, { force: true });
      }
    } catch { /* no cache yet */ }
  }

  // ---------- send as me ----------

  private async sendToSelf(text: string) {
    const phone = this.st.me?.phone;
    if (!phone) return;
    await this.wa.request({ method: 'send-text', jid: `${phone.replace(/\D/g, '')}@s.whatsapp.net`, text });
  }

  private async replyToAssistant(text: string) {
    const a = this.adapter;
    if (!a) return;
    const src = a.replySource(this.settings);
    if (src?.kind === 'whatsapp') {
      await this.wa.request({ method: 'send-text', jid: src.jid, text: `AI Assistant Forwarder: ${text}` });
    } else {
      await a.notify('AI Assistant Forwarder: send-as-me update', text, this.ctx());
    }
  }

  async pollReplies() {
    const s = this.settings;
    if (!s.setupComplete || !s.sendAsMe.enabled) return;
    const src = this.adapter?.replySource(s);
    if (src?.kind !== 'email' || !s.email.extendedAccess) return;
    const since = Math.max(this.now() - 60 * 60_000, (this.st.lastMailPoll || this.now()) - 5 * 60_000);
    try {
      const mails = await this.emailTransport().fetchFrom(src.from, since);
      this.st.lastMailPoll = this.now();
      for (const m of mails) {
        if (this.st.processedMail[m.id]) continue;
        this.st.processedMail[m.id] = this.now();
        if (!m.verified) {
          if (parseCommands(m.text).length) this.activity('alert', `Ignored a send-as-me email that claimed to be from ${m.from} but failed the sender check.`);
          continue;
        }
        for (const cmd of parseCommands(m.text)) await this.sam.handleCommand(cmd, m.sentAt, 'email');
      }
      const cutoff = this.now() - 7 * 24 * 3600e3;
      for (const [k, t] of Object.entries(this.st.processedMail)) if (t < cutoff) delete this.st.processedMail[k];
      this.changed();
    } catch (e) {
      this.log.warn(`Checking for replies failed: ${(e as Error).message}`);
    }
  }

  // ---------- alerts ----------

  private async alert(kind: AlertKind, text: string) {
    const title = kind === 'all-clear' ? 'WhatsApp is connected again' : 'WhatsApp needs attention';
    if (this.settings.alertsDesktop) this.d.desktopNotify(title, text);
    this.activity('alert', text);
    if (this.settings.alertsEmail && this.settings.email.address) {
      try {
        const t = this.emailTransport();
        await t.send({ to: t.address, subject: `AI Assistant Forwarder: ${title}`, text }, { tidySent: false });
      } catch (e) {
        this.log.warn(`Alert email failed: ${(e as Error).message}`);
      }
    }
  }

  activity(kind: ActivityEntry['kind'], text: string) {
    this.st.activity.unshift({ at: this.now(), kind, text });
    if (this.st.activity.length > 300) this.st.activity.length = 300;
    this.changed();
  }

  // ---------- actions from the UI ----------

  updateSettings(patch: Partial<Settings>) {
    const before = this.settings;
    this.settings = {
      ...before, ...patch,
      email: { ...before.email, ...(patch.email ?? {}) },
      sendAsMe: { ...before.sendAsMe, ...(patch.sendAsMe ?? {}) },
      assistantFields: patch.assistantFields ?? before.assistantFields,
    };
    this.settings.digestIntervalMin = Math.min(240, Math.max(1, Math.round(this.settings.digestIntervalMin || 5)));
    this.settings.sendAsMe.hourlyLimit = Math.min(100, Math.max(1, Math.round(this.settings.sendAsMe.hourlyLimit || 10)));
    this.settings.aboutMe = (this.settings.aboutMe ?? '').trim().slice(0, MAX_ABOUT_ME);
    this.settingsFile.save(this.settings);
    if (before.digestIntervalMin !== this.settings.digestIntervalMin) this.scheduleDigest();
    if (before.assistantId !== this.settings.assistantId) this.pushConfig();
    this.emit('settings', before);
    this.emit('state');
  }

  setChat(id: string, patch: { selected?: boolean; sendMode?: SendMode; note?: string }) {
    const c = this.st.chats[id];
    if (!c) return;
    const { note, ...rest } = patch;
    if (note !== undefined) {
      const clean = note.trim().slice(0, MAX_CHAT_NOTE);
      if (clean) c.note = clean; else delete c.note;
    }
    Object.assign(c, rest);
    if (Object.keys(rest).length) this.pushConfig();
    this.changed();
  }

  /** The user's own notes for a digest: who they are, and what each chat is. */
  private digestContext(): Pick<DigestOptions, 'aboutMe' | 'chatNotes'> {
    const chatNotes: Record<string, string> = {};
    for (const c of Object.values(this.st.chats)) if (c.note) chatNotes[c.id] = c.note;
    return { aboutMe: this.settings.aboutMe, chatNotes };
  }

  async addByPhone(phone: string): Promise<{ ok: boolean; error?: string; id?: string }> {
    try {
      const r = await this.wa.request<{ exists: boolean; jid: string | null }>({ method: 'check-number', phone }, 20_000);
      if (!r.exists || !r.jid) return { ok: false, error: 'That number is not on WhatsApp.' };
      const digits = phone.replace(/\D/g, '');
      const cur = this.st.chats[r.jid];
      this.st.chats[r.jid] = cur
        ? { ...cur, selected: true }
        : { id: r.jid, name: `+${digits}`, kind: 'direct', phone: `+${digits}`, sendMode: 'off', selected: true };
      this.pushConfig();
      this.changed();
      return { ok: true, id: r.jid };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  async signIn(provider: 'google' | 'microsoft', extended: boolean) {
    const t = await this.oauth.signIn(provider, extended);
    this.updateSettings({ email: { provider, address: t.email, extendedAccess: hasExtended(t) } });
    this.activity('info', `Signed in to email as ${t.email}.`);
    return t.email;
  }

  signOut() {
    this.oauth.signOut();
    this.updateSettings({ email: { provider: null, address: null, extendedAccess: false } });
  }

  async cleanupSent() {
    const n = await this.emailTransport().cleanupSent();
    this.activity('info', `Moved ${n} old digest email${n === 1 ? '' : 's'} out of your Sent folder.`);
    return n;
  }

  teachPrompt(): string {
    const a = this.adapter;
    if (!a) return '';
    return a.teachPrompt(this.settings, { sendAsMe: this.sendAsMeAvailable() && this.settings.sendAsMe.enabled });
  }

  sendAsMeAvailable(): boolean {
    const a = this.adapter;
    return !!a && a.info.canReply && a.info.status === 'available';
  }

  getState(): AppState {
    return {
      settings: this.settings,
      health: this.st.health,
      qr: this.qr,
      pairing: this.pairing,
      me: this.st.me,
      chats: Object.values(this.st.chats).sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0) || a.name.localeCompare(b.name)),
      queueCount: this.queue.size,
      nextDigestAt: this.settings.paused ? null : this.nextDigestAt,
      requests: this.sam.data.requests.slice(0, 100),
      activity: this.st.activity.slice(0, 100),
      assistants: ADAPTERS.map((a) => a.info),
      version: this.d.version ?? '0.0.0',
      update: this.update,
      oauthConfigured: { google: this.oauth.configured('google'), microsoft: this.oauth.configured('microsoft') },
    };
  }
}

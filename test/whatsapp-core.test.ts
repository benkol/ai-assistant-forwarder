import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { WaCore } from '../src/main/whatsapp/core.js';
import type { WorkerConfig } from '../src/main/whatsapp/protocol.js';
import { flush, makeFakeEnv, ME_LID, ME_PN, textMsg } from './fakeWhatsApp.js';

const FAMILY = '120363000000000001@g.us';
const ALICE_PN = '447700900123@s.whatsapp.net';
const ALICE_LID = '88000000000123@lid';
const INSTINCT = '16508702892@s.whatsapp.net';

function setup(cfg: Partial<WorkerConfig> = {}) {
  const env = makeFakeEnv();
  const core = new WaCore({
    baileys: env.baileys,
    emit: env.emit,
    setTimer: (fn, ms) => { const t = { fn, ms }; env.timers.push(t); return t; },
    clearTimer: (t) => { const i = env.timers.indexOf(t as never); if (i >= 0) env.timers.splice(i, 1); },
  });
  const config: WorkerConfig = {
    mediaDir: fs.mkdtempSync(path.join(os.tmpdir(), 'aaf-media-')),
    selected: [FAMILY, ALICE_PN], excluded: [INSTINCT], assistantChat: INSTINCT, ...cfg,
  };
  return { env, core, config };
}

async function linked(cfg?: Partial<WorkerConfig>) {
  const s = setup(cfg);
  await s.core.start(null, {}, s.config);
  s.env.socks[0].open();
  await flush();
  return s;
}

const items = (env: ReturnType<typeof makeFakeEnv>) => env.events.filter((e) => e.type === 'item').map((e) => (e as unknown as { item: any }).item);

describe('WhatsApp core', () => {
  it('fetches the WhatsApp Web version on every connect, falling back when isLatest is false', async () => {
    const { env, core, config } = setup();
    env.webVersion = { version: [1, 1, 1], isLatest: false, error: new Error('fetch failed') };
    await core.start(null, {}, config);
    expect(env.versionCalls).toEqual(['web', 'baileys']);
    expect(env.socks[0].opts.version).toEqual([2, 2999, 9]);

    env.webVersion = { version: [2, 3000, 5], isLatest: true };
    env.socks[0].open();
    env.socks[0].close(405);
    await env.runTimers();
    expect(env.versionCalls).toEqual(['web', 'baileys', 'web']);
    expect(env.socks[1].opts.version).toEqual([2, 3000, 5]);
  });

  it('treats QR expiry (408) while linking as normal, not as a disconnect', async () => {
    const { env, core, config } = setup();
    await core.start(null, {}, config);
    env.socks[0].emit('connection.update', { qr: 'QR-1' });
    env.socks[0].close(408);
    expect(env.events.some((e) => e.type === 'log')).toBe(false);
    expect(env.events.some((e) => e.type === 'link' && e.state === 'reconnecting')).toBe(false);
    expect(env.events).toContainEqual({ type: 'qr', qr: 'QR-1' });
    await env.runTimers();
    expect(env.socks).toHaveLength(2);
  });

  it('stops offering QR codes after a while and reports it', async () => {
    const { env, core, config } = setup();
    await core.start(null, {}, config);
    for (let i = 0; i < 12; i++) {
      env.socks[env.socks.length - 1].close(408);
      await env.runTimers();
    }
    expect(env.events).toContainEqual({ type: 'link', state: 'unlinked', detail: 'qr-idle' });
  });

  it('links with a code typed on the phone, with a new code each time the connection is renewed', async () => {
    const { env, core, config } = setup();
    await core.start(null, {}, config);
    env.socks[0].emit('connection.update', { qr: 'QR-1' });

    await core.pairWithPhone('+972 54-123 4567');
    expect(env.socks[0].ended).toBe(true);
    expect(env.socks).toHaveLength(2);
    env.socks[1].emit('connection.update', { qr: 'QR-2' });
    env.socks[1].emit('connection.update', { qr: 'QR-3' }); // a second QR on the same connection: no second code
    await flush();
    expect(env.socks[1].pairingRequests).toEqual(['972541234567']);
    expect(env.events).toContainEqual({ type: 'pairing-code', code: 'ABCD1234' });
    // Phone-number linking needs a standard device name; the QR connection used our own.
    expect(env.socks[0].opts.browser[0]).toBe('AI Assistant Forwarder');
    expect(env.socks[1].opts.browser.slice(0, 2)).toEqual(['Windows', 'Chrome']);

    // The code expires with the connection. Asking for it filled in creds.me, but that
    // must not count as linked: no "reconnecting", and the next connection starts clean.
    env.socks[1].close(408);
    expect(env.events.some((e) => e.type === 'link' && e.state === 'reconnecting')).toBe(false);
    await env.runTimers();
    expect(env.socks).toHaveLength(3);
    expect(env.socks[2].opts.auth.creds.me).toBeUndefined();
    env.socks[2].emit('connection.update', { qr: 'QR-4' });
    await flush();
    expect(env.socks[2].pairingRequests).toEqual(['972541234567']);

    env.socks[2].open();
    await flush();
    expect(env.events).toContainEqual({ type: 'link', state: 'connected' });
    expect(env.events).toContainEqual({ type: 'pairing-code', code: null });
    await expect(core.pairWithPhone('+972541234567')).rejects.toThrow(/already linked/);
  });

  it('reports a pairing code failure, and goes back to the QR code when asked', async () => {
    const { env, core, config } = setup();
    await core.start(null, {}, config);
    await core.pairWithPhone('447700900001');
    env.socks[1].pairingFails = true;
    env.socks[1].emit('connection.update', { qr: 'QR-1' });
    await flush();
    expect(env.events).toContainEqual({ type: 'pairing-code', code: null, error: expect.stringMatching(/did not give a code/) });

    await core.pairWithPhone(null);
    env.socks[2].emit('connection.update', { qr: 'QR-2' });
    await flush();
    expect(env.socks[2].pairingRequests).toEqual([]);
    expect(env.events.at(-1)).toEqual({ type: 'qr', qr: 'QR-2' });
  });

  it('backs off on disconnects and reports 401 as unlinked', async () => {
    const { env, core } = await linked();
    env.socks[0].close(428);
    expect(env.timers.map((t) => t.ms)).toContain(2000);
    expect(env.events).toContainEqual({ type: 'link', state: 'reconnecting', code: 428 });
    await env.runTimers();
    env.socks[1].close(428);
    expect(env.timers.map((t) => t.ms)).toContain(5000);
    await env.runTimers();
    env.socks[2].close(401);
    expect(env.events.filter((e) => e.type === 'unlinked')).toHaveLength(1);
    expect(env.timers.filter((t) => t.ms !== 500)).toHaveLength(0);
    void core;
  });

  it('saves the login (encrypted by main) and restores it', async () => {
    const { env } = await linked();
    await env.runTimers();
    const save = env.events.filter((e) => e.type === 'auth-save').pop() as { data: string };
    expect(JSON.parse(save.data).creds.registered).toBe(true);

    const s2 = setup();
    await s2.core.start(save.data, {}, s2.config);
    expect(s2.env.socks[0].opts.auth.creds.registered).toBe(true);
    expect(s2.env.events).toContainEqual({ type: 'link', state: 'connecting' });
  });

  it('forwards selected chats, including offline (append) messages, and skips old ones', async () => {
    const { env } = await linked();
    const sock = env.socks[0];
    sock.emit('messages.upsert', { type: 'notify', messages: [textMsg({ chat: FAMILY, participant: ALICE_PN, pushName: 'Alice', text: 'Lunch?' })] });
    sock.emit('messages.upsert', { type: 'append', messages: [textMsg({ chat: FAMILY, participant: ALICE_PN, text: 'while you were away' })] });
    sock.emit('messages.upsert', { type: 'append', messages: [textMsg({ chat: FAMILY, text: 'old', ts: Date.now() - 25 * 3600e3 })] });
    sock.emit('messages.upsert', { type: 'notify', messages: [textMsg({ chat: '447700900999@s.whatsapp.net', text: 'not selected' })] });
    await flush();
    const got = items(env);
    expect(got.map((i) => i.text)).toEqual(['Lunch?', 'while you were away']);
    expect(got[0].senderName).toBe('Alice');
    expect(got[0].chatKind).toBe('group');
  });

  it('never forwards status, broadcasts, newsletters, the self chat or the assistant chat', async () => {
    const { env } = await linked({ selected: ['status@broadcast', 'x@newsletter', ME_PN, INSTINCT, FAMILY] });
    const sock = env.socks[0];
    for (const chat of ['status@broadcast', '123@broadcast', '1203@newsletter', INSTINCT]) {
      sock.emit('messages.upsert', { type: 'notify', messages: [textMsg({ chat, text: 'x' })] });
    }
    sock.emit('messages.upsert', { type: 'notify', messages: [textMsg({ chat: ME_LID, fromMe: true, text: 'YES 3' })] });
    await flush();
    expect(items(env)).toHaveLength(0);
    expect(env.events).toContainEqual(expect.objectContaining({ type: 'self-message', text: 'YES 3' }));
    expect(env.events).toContainEqual(expect.objectContaining({ type: 'assistant-message', text: 'x' }));
  });

  it('stores LID chats under the phone number once the mapping is known', async () => {
    const { env } = await linked();
    const sock = env.socks[0];
    sock.emit('messages.upsert', { type: 'notify', messages: [textMsg({ chat: ALICE_LID, remoteJidAlt: ALICE_PN, pushName: 'Alice', text: 'hi from lid' })] });
    await flush();
    expect(items(env)[0].chatId).toBe(ALICE_PN);
    expect(env.events).toContainEqual({ type: 'alias', lid: ALICE_LID, pn: ALICE_PN });

    // Mapping learned later from lid-mapping.update moves the chat entry.
    const BOB_LID = '77000000000555@lid';
    const BOB_PN = '447700900555@s.whatsapp.net';
    sock.emit('messages.upsert', { type: 'notify', messages: [textMsg({ chat: BOB_LID, pushName: 'Bob', text: 'yo' })] });
    sock.emit('lid-mapping.update', { lid: BOB_LID, pn: BOB_PN });
    sock.emit('messaging-history.set', { chats: [], contacts: [], messages: [], lidPnMappings: [{ lid: '1@lid', pn: '1@s.whatsapp.net' }] });
    await env.runTimers();
    const chats = env.events.filter((e) => e.type === 'chats').pop() as { chats: { id: string; name: string }[] };
    expect(chats.chats.map((c) => c.id)).toContain(BOB_PN);
    expect(chats.chats.map((c) => c.id)).not.toContain(BOB_LID);
    expect(env.events).toContainEqual({ type: 'alias', lid: '1@lid', pn: '1@s.whatsapp.net' });
  });

  it('downloads media into the cache with a name that includes the source', async () => {
    const { env } = await linked();
    env.socks[0].groups = {};
    env.socks[0].emit('chats.upsert', [{ id: FAMILY, name: 'Family Group' }]);
    env.socks[0].emit('messages.upsert', {
      type: 'notify',
      messages: [textMsg({ chat: FAMILY, participant: ALICE_PN, pushName: 'Alice', message: { imageMessage: { mimetype: 'image/jpeg', caption: 'Look' } } })],
    });
    await flush(); await flush();
    const it0 = items(env)[0];
    expect(it0.media.fileName).toMatch(/^\d{4}-\d{2}-\d{2}_\d{6}_Family-Group_Alice_image\.jpg$/);
    expect(fs.readFileSync(it0.media.path, 'utf8')).toBe('fake-file-bytes');
  });

  it('does not forward its own sent messages back as commands', async () => {
    const { env, core } = await linked();
    const id = await core.sendText(ME_PN, 'Your assistant wants to send… Reply YES 1');
    env.socks[0].emit('messages.upsert', { type: 'notify', messages: [textMsg({ id, chat: ME_PN, fromMe: true, text: 'Reply YES 1' })] });
    await flush();
    expect(env.events.some((e) => e.type === 'self-message')).toBe(false);
  });
});

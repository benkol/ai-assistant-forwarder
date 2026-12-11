import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Engine } from '../src/main/engine.js';
import { SecretStore, testCipher } from '../src/main/store.js';
import { WaCore } from '../src/main/whatsapp/core.js';
import type { WorkerHandle } from '../src/main/whatsapp/client.js';
import type { RequestEnvelope } from '../src/main/whatsapp/protocol.js';
import { fakeFetch } from './fakeMail.js';
import { flush, makeFakeEnv, ME_PN, textMsg } from './fakeWhatsApp.js';

const FAMILY = '120363000000000001@g.us';
const INSTINCT = '16508702892@s.whatsapp.net';

/** Runs the real WaCore in-process, behind the same message protocol as the worker. */
function inProcessWorker(env: ReturnType<typeof makeFakeEnv>): () => WorkerHandle {
  return () => {
    const listeners: ((m: unknown) => void)[] = [];
    const send = (m: unknown) => setTimeout(() => listeners.forEach((l) => l(m)), 0);
    const core = new WaCore({ baileys: env.baileys, emit: (event) => send({ kind: 'event', event }) });
    return {
      postMessage: async (m: unknown) => {
        const { id, req } = m as RequestEnvelope;
        try {
          let result: unknown;
          if (req.method === 'start') result = await core.start(req.auth, req.aliases, req.config);
          else if (req.method === 'config') result = core.setConfig(req.config);
          else if (req.method === 'send-text') result = await core.sendText(req.jid, req.text);
          else if (req.method === 'check-number') result = await core.checkNumber(req.phone);
          else if (req.method === 'pair-phone') result = await core.pairWithPhone(req.phone);
          else if (req.method === 'stop') result = core.stop();
          send({ kind: 'res', id, ok: true, result });
        } catch (e) {
          send({ kind: 'res', id, ok: false, error: (e as Error).message });
        }
      },
      on: ((ev: string, cb: (m: unknown) => void) => { if (ev === 'message') listeners.push(cb); }) as WorkerHandle['on'],
      kill: () => {},
    };
  };
}

const engines: Engine[] = [];
afterEach(async () => { for (const e of engines.splice(0)) await e.stop(); });

async function setup(assistant: 'grok' | 'instinct') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aaf-engine-'));
  const secrets = new SecretStore(path.join(dir, 'secrets'), testCipher);
  await secrets.set('oauth', JSON.stringify({ provider: 'google', accessToken: 'AT', refreshToken: 'RT', expiresAt: Date.now() + 3600e3, scope: 'gmail.send https://www.googleapis.com/auth/gmail.modify', email: 'me@gmail.com' }));
  const env = makeFakeEnv();
  const mail = fakeFetch({ 'POST /upload/gmail/v1/users/me/messages/send': () => ({ json: { id: 'G1' } }) });
  const notes: string[] = [];
  const engine = new Engine({
    dataDir: dir, cipher: testCipher, oauthConfig: { google: { clientId: 'x' } },
    openExternal: () => {}, desktopNotify: (t) => notes.push(t), spawnWorker: inProcessWorker(env), fetchImpl: mail.impl,
  });
  engines.push(engine);
  await engine.init();
  engine.updateSettings({
    setupComplete: true, setupStep: 'done', assistantId: assistant,
    assistantFields: { address: assistant === 'grok' ? 'bot@mail.grokbot.com' : 'me@mail.instinct.com' },
    email: { provider: 'google', address: 'me@gmail.com', extendedAccess: true },
  });
  await engine.startWhatsApp();
  env.socks[0].groups = { [FAMILY]: { id: FAMILY, subject: 'Family Group' } };
  env.socks[0].open();
  await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 1100)); // chat list is sent after 1s
  return { engine, env, mail, dir, notes };
}

describe('engine end to end (fake WhatsApp, fake Gmail)', () => {
  it('forwards a selected group to the assistant by email', async () => {
    const { engine, env, mail } = await setup('grok');
    expect(engine.getState().health.link).toBe('connected');
    expect(engine.getState().chats.map((c) => c.name)).toContain('Family Group');
    engine.setChat(FAMILY, { selected: true });
    await flush();

    env.socks[0].emit('messages.upsert', { type: 'notify', messages: [textMsg({ chat: FAMILY, participant: '447700900123@s.whatsapp.net', pushName: 'Alice', text: 'Dinner at 7?' })] });
    env.socks[0].emit('messages.upsert', { type: 'notify', messages: [textMsg({ chat: '447700900999@s.whatsapp.net', text: 'not picked' })] });
    await new Promise((r) => setTimeout(r, 20));
    expect(engine.getState().queueCount).toBe(1);

    expect(await engine.deliverDigest()).toEqual({ sent: 1 });
    const body = Buffer.from((mail.calls[0].body as string).replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
    expect(body).toContain('To: bot@mail.grokbot.com');
    expect(body).toContain('Group: Family Group');
    expect(body).toContain('Alice: Dinner at 7?');
    expect(engine.getState().queueCount).toBe(0);
    expect(await engine.deliverDigest()).toEqual({ sent: 0 }); // nothing new, nothing sent
  });

  it('keeps the queue when delivery fails, and when paused', async () => {
    const { engine, env, mail } = await setup('grok');
    engine.setChat(FAMILY, { selected: true });
    await flush();
    env.socks[0].emit('messages.upsert', { type: 'notify', messages: [textMsg({ chat: FAMILY, participant: '1@s.whatsapp.net', text: 'x' })] });
    await new Promise((r) => setTimeout(r, 20));
    engine.updateSettings({ paused: true });
    expect(await engine.deliverDigest()).toEqual({ sent: 0 });
    engine.updateSettings({ paused: false, assistantFields: { address: '' } });
    expect(await engine.deliverDigest()).toEqual({ error: expect.stringMatching(/type grok bot's email address/i) });
    expect(engine.getState().queueCount).toBe(1);
    expect(mail.calls).toHaveLength(0);
  });

  it('never forwards or answers the Instinct chat or "Message yourself"', async () => {
    const { engine, env } = await setup('instinct');
    const sock = env.socks[0];
    sock.emit('messages.upsert', { type: 'notify', messages: [textMsg({ chat: INSTINCT, text: 'SEND-AS-ME\nTo: Family Group\nMessage: Running late' })] });
    sock.emit('messages.upsert', { type: 'notify', messages: [textMsg({ chat: ME_PN, fromMe: true, text: 'YES 1' })] });
    await new Promise((r) => setTimeout(r, 30));
    expect(engine.getState().queueCount).toBe(0);
    expect(sock.sent).toHaveLength(0);
  });

  it('removes settings and files left over from "send as me"', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aaf-engine-'));
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ setupComplete: true, sendAsMe: { enabled: true, hourlyLimit: 10 } }));
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ chats: { [FAMILY]: { id: FAMILY, name: 'Family Group', kind: 'group', selected: true, sendMode: 'ask' } }, aliases: {}, activity: [], processedMail: { a: 1 }, lastMailPoll: 1, me: null }));
    fs.writeFileSync(path.join(dir, 'send-as-me.json'), JSON.stringify({ requests: [], nextId: 1 }));
    const engine = new Engine({
      dataDir: dir, cipher: testCipher, oauthConfig: { google: { clientId: 'x' } },
      openExternal: () => {}, desktopNotify: () => {}, spawnWorker: inProcessWorker(makeFakeEnv()),
    });
    engines.push(engine);
    expect('sendAsMe' in engine.settings).toBe(false);
    expect(fs.existsSync(path.join(dir, 'send-as-me.json'))).toBe(false);
    expect(engine.getState().chats[0]).not.toHaveProperty('sendMode');
    expect(engine.getState().chats[0].selected).toBe(true);
    engine.flush();
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
    expect(saved).not.toHaveProperty('processedMail');
  });

  it('checks the phone number before asking WhatsApp for a pairing code', async () => {
    const { engine } = await setup('grok');
    expect(await engine.linkWithPhone('054-123-4567')).toEqual({ ok: false, error: expect.stringMatching(/country code/) });
    expect(await engine.linkWithPhone('+972 54')).toEqual({ ok: false, error: expect.stringMatching(/full WhatsApp number/) });
    expect(await engine.linkWithPhone('00972 54 123 4567')).toEqual({ ok: false, error: 'WhatsApp is already linked.' });
    expect(engine.getState().pairing).toEqual({ code: null });
  });

  it('moves a chat stored under a LID to the phone number, keeping the selection', async () => {
    const { engine, env } = await setup('grok');
    const LID = '77000000000555@lid';
    const PN = '447700900555@s.whatsapp.net';
    env.socks[0].emit('messages.upsert', { type: 'notify', messages: [textMsg({ chat: LID, pushName: 'Bob', text: 'yo' })] });
    await new Promise((r) => setTimeout(r, 1100));
    engine.setChat(LID, { selected: true, note: 'My brother' });
    env.socks[0].emit('lid-mapping.update', { lid: LID, pn: PN });
    await new Promise((r) => setTimeout(r, 20));
    const chats = engine.getState().chats;
    expect(chats.find((c) => c.id === LID)).toBeUndefined();
    expect(chats.find((c) => c.id === PN)?.selected).toBe(true);
    expect(chats.find((c) => c.id === PN)?.note).toBe('My brother');
  });

  it('sends my notes about me and the chat above the line, and keeps them when the chat list refreshes', async () => {
    const { engine, env, mail } = await setup('grok');
    engine.setChat(FAMILY, { selected: true, note: `  The family group  ${'x'.repeat(400)}` });
    expect(engine.getState().chats.find((c) => c.id === FAMILY)?.note).toHaveLength(300);
    engine.setChat(FAMILY, { note: '  The family group ' });
    expect(engine.getState().chats.find((c) => c.id === FAMILY)?.note).toBe('The family group');
    engine.updateSettings({ aboutMe: ' Two kids: Alex (9) and Maya (6). ' });
    expect(engine.getState().settings.aboutMe).toBe('Two kids: Alex (9) and Maya (6).');

    // A fresh chat list from WhatsApp must not wipe the note.
    env.socks[0].groups = { [FAMILY]: { id: FAMILY, subject: 'Family Group (renamed)' } };
    env.socks[0].emit('messages.upsert', { type: 'notify', messages: [textMsg({ chat: FAMILY, participant: '447700900123@s.whatsapp.net', pushName: 'Alice', text: 'Dinner at 7?' })] });
    await new Promise((r) => setTimeout(r, 1100));
    expect(engine.getState().chats.find((c) => c.id === FAMILY)?.note).toBe('The family group');

    expect(await engine.deliverDigest()).toEqual({ sent: 1 });
    const body = Buffer.from((mail.calls[0].body as string).replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
    const line = body.indexOf('-----');
    expect(body.indexOf('Two kids: Alex (9) and Maya (6).')).toBeGreaterThan(-1);
    expect(body.indexOf('Two kids')).toBeLessThan(line);
    expect(body.indexOf(': The family group')).toBeLessThan(line);
    expect(body.indexOf('Alice: Dinner at 7?')).toBeGreaterThan(line);

    engine.setChat(FAMILY, { note: '   ' });
    expect(engine.getState().chats.find((c) => c.id === FAMILY)?.note).toBeUndefined();
  });
});

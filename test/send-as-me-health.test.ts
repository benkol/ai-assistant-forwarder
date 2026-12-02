import { describe, expect, it } from 'vitest';
import type { ChatInfo } from '../src/shared/types.js';
import { DEFAULT_SETTINGS } from '../src/shared/types.js';
import { emptySendAsMe, parseApproval, parseCommands, SendAsMe } from '../src/main/sendAsMe.js';
import { emptyHealth, HealthMonitor, type AlertKind } from '../src/main/health.js';

describe('command parsing', () => {
  it('reads command blocks and ignores quoted ones', () => {
    const text = [
      'Sure, sending now.',
      'SEND-AS-ME',
      'To: Family Group',
      'Message: Running 10 minutes late',
      '',
      'SEND-AS-ME',
      'To: +44 7700 900123',
      'Message: See you soon',
      '',
      'On Tue, 2 Dec 2026 at 14:00, Me <me@x.com> wrote:',
      'SEND-AS-ME',
      'To: Boss',
      'Message: I quit',
    ].join('\n');
    expect(parseCommands(text)).toEqual([
      { to: 'Family Group', message: 'Running 10 minutes late' },
      { to: '+44 7700 900123', message: 'See you soon' },
    ]);
    expect(parseCommands('> SEND-AS-ME\n> To: X\n> Message: y')).toEqual([]);
    expect(parseApproval(' yes 3 ')).toEqual({ yes: true, id: 3 });
    expect(parseApproval('NO #12')).toEqual({ yes: false, id: 12 });
    expect(parseApproval('Reply YES 3 to send')).toBeNull();
  });
});

function setup(chats: ChatInfo[], enabled = true) {
  let now = 1_800_000_000_000;
  const sent: [string, string][] = [];
  const self: string[] = [];
  const replies: string[] = [];
  const settings = { ...DEFAULT_SETTINGS, sendAsMe: { enabled, hourlyLimit: 2 } };
  const sam = new SendAsMe(emptySendAsMe(), {
    settings: () => settings, chats: () => chats,
    resolvePhone: async (p) => (p.startsWith('+000') ? null : `${p.replace(/\D/g, '')}@s.whatsapp.net`),
    send: async (j, t) => { sent.push([j, t]); },
    notifySelf: async (t) => { self.push(t); },
    replyToAssistant: async (t) => { replies.push(t); },
    onChange: () => {}, activity: () => {},
    now: () => now,
  });
  return { sam, sent, self, replies, advance: (ms: number) => { now += ms; }, now: () => now };
}

const chat = (id: string, name: string, sendMode: ChatInfo['sendMode']): ChatInfo => ({ id, name, kind: 'group', selected: true, sendMode });

describe('send as me', () => {
  it('is off by default for every chat', async () => {
    const s = setup([chat('1@g.us', 'Family', 'off')]);
    const r = await s.sam.handleCommand({ to: 'Family', message: 'hi' }, s.now(), 'email');
    expect(r.status).toBe('refused');
    expect(s.sent).toHaveLength(0);
    expect(s.replies[0]).toMatch(/not on the allowed list/);
  });

  it('asks the user, and sends on YES', async () => {
    const s = setup([chat('1@g.us', 'Family', 'ask')]);
    const r = await s.sam.handleCommand({ to: 'family', message: 'hi' }, s.now(), 'email');
    expect(r.status).toBe('pending');
    expect(s.self[0]).toContain(`Reply YES ${r.id} to send it, or NO ${r.id}`);
    expect(await s.sam.handleSelfMessage(`YES ${r.id}`, s.now())).toBe('Sent to Family.');
    expect(s.sent).toEqual([['1@g.us', 'hi']]);
    expect(s.replies.at(-1)).toMatch(/approved and sent/);
  });

  it('refuses NO, expires after 24 hours, and ignores late commands', async () => {
    const s = setup([chat('1@g.us', 'Family', 'ask')]);
    const a = await s.sam.handleCommand({ to: 'Family', message: 'a' }, s.now(), 'email');
    await s.sam.handleSelfMessage(`NO ${a.id}`, s.now());
    expect(s.sam.data.requests.find((x) => x.id === a.id)!.status).toBe('rejected');

    const b = await s.sam.handleCommand({ to: 'Family', message: 'b' }, s.now(), 'email');
    s.advance(24 * 3600e3 + 1);
    expect(await s.sam.decide(b.id, true)).toMatch(/already expired/);

    const late = await s.sam.handleCommand({ to: 'Family', message: 'c' }, s.now() - 31 * 60e3, 'email');
    expect(late.status).toBe('refused');
    expect(late.reason).toMatch(/30 minutes late/);
    expect(s.sent).toHaveLength(0);
  });

  it('sends automatically for "auto" chats, up to the hourly limit, and never twice', async () => {
    const s = setup([chat('1@g.us', 'Family', 'auto')]);
    await s.sam.handleCommand({ to: 'Family', message: 'one' }, s.now(), 'whatsapp');
    await s.sam.handleCommand({ to: 'Family', message: 'one' }, s.now(), 'whatsapp');
    await s.sam.handleCommand({ to: 'Family', message: 'two' }, s.now(), 'whatsapp');
    const third = await s.sam.handleCommand({ to: 'Family', message: 'three' }, s.now(), 'whatsapp');
    expect(s.sent.map((x) => x[1])).toEqual(['one', 'two']);
    expect(third.reason).toMatch(/limit of 2/);
    s.advance(61 * 60e3);
    await s.sam.handleCommand({ to: 'Family', message: 'four' }, s.now(), 'whatsapp');
    expect(s.sent).toHaveLength(3);
  });

  it('treats unknown phone numbers as not allowed, and refuses when the feature is off', async () => {
    const s = setup([]);
    expect((await s.sam.handleCommand({ to: '+44 7700 900999', message: 'x' }, s.now(), 'email')).reason).toMatch(/allowed list/);
    expect((await s.sam.handleCommand({ to: '+000 1234567', message: 'x' }, s.now(), 'email')).reason).toMatch(/not on WhatsApp/);
    const off = setup([chat('1@g.us', 'Family', 'auto')], false);
    expect((await off.sam.handleCommand({ to: 'Family', message: 'x' }, off.now(), 'email')).reason).toMatch(/turned off/);
  });
});

describe('health alerts', () => {
  function mk() {
    let now = 0;
    const alerts: AlertKind[] = [];
    const h = new HealthMonitor(emptyHealth(), { active: () => true, alert: async (k) => { alerts.push(k); }, onChange: () => {}, now: () => now });
    return { h, alerts, at: (t: number) => { now = t; } };
  }
  const MIN = 60e3;

  it('alerts after 30 minutes down, reminds daily, and sends exactly one all-clear', async () => {
    const { h, alerts, at } = mk();
    await h.setLink('connected');
    at(0); await h.setLink('reconnecting');
    at(29 * MIN); await h.tick();
    expect(alerts).toEqual([]);
    at(31 * MIN); await h.tick();
    for (let t = 32; t < 120; t++) { at(t * MIN); await h.tick(); }
    expect(alerts).toEqual(['down']);
    at(31 * MIN + 24 * 60 * MIN); await h.tick();
    expect(alerts).toEqual(['down', 'reminder']);
    at(2000 * MIN); await h.setLink('connected');
    for (let t = 2001; t < 2100; t++) { at(t * MIN); await h.tick(); }
    expect(alerts).toEqual(['down', 'reminder', 'all-clear']);
    expect(h.state.outageReported).toBe(false);
  });

  it('alerts right away when unlinked, and stays quiet for short blips', async () => {
    const { h, alerts, at } = mk();
    await h.setLink('connected');
    at(MIN); await h.setLink('reconnecting');
    at(5 * MIN); await h.setLink('connected');
    expect(alerts).toEqual([]);
    at(6 * MIN); await h.setLink('unlinked');
    expect(alerts).toEqual(['unlinked']);
  });
});

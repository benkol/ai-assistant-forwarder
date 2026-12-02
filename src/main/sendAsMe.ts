// "Send as me": the assistant asks the app to send a WhatsApp message from the
// user's account. Forwarded messages are untrusted input, and an assistant can be
// tricked by them, so every request goes through these checks:
//   per-chat allowlist (off / ask me / auto; default off), an hourly limit,
//   a 30-minute lateness cut-off, a 24-hour approval expiry, and a log.

import type { ChatInfo, SendRequest, Settings } from '../shared/types.js';

export const LATE_MS = 30 * 60 * 1000;
export const EXPIRY_MS = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const KEEP = 500;

export interface Command { to: string; message: string }

/** Remove quoted earlier messages, so a quoted command never runs twice. */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  for (const line of lines) {
    if (/^On .+ wrote:\s*$/i.test(line.trim())) break;
    if (/^-{2,}\s*Original Message\s*-{2,}/i.test(line.trim())) break;
    if (/^_{5,}$/.test(line.trim())) break; // Outlook separator
    if (/^>/.test(line.trim())) continue;
    out.push(line);
  }
  return out.join('\n');
}

export function parseCommands(text: string): Command[] {
  const clean = stripQuoted(text);
  const blocks = clean.split(/^\s*\**SEND-AS-ME\**\s*$/im).slice(1);
  const out: Command[] = [];
  for (const b of blocks) {
    const to = b.match(/^\s*\**To\**:\s*(.+)$/im)?.[1]?.trim();
    const msgMatch = b.match(/^\s*\**Message\**:\s*([\s\S]*)$/im);
    const message = msgMatch?.[1]?.trim();
    if (to && message) out.push({ to: to.replace(/^["<]|[">]$/g, ''), message });
  }
  return out;
}

export function parseApproval(text: string): { yes: boolean; id: number } | null {
  const m = text.trim().match(/^(YES|NO)\s*#?\s*(\d{1,6})$/i);
  return m ? { yes: m[1].toUpperCase() === 'YES', id: Number(m[2]) } : null;
}

export interface SendAsMeData { requests: SendRequest[]; nextId: number }
export const emptySendAsMe = (): SendAsMeData => ({ requests: [], nextId: 1 });

export interface SendAsMeDeps {
  settings(): Settings;
  chats(): ChatInfo[];
  /** Resolve a phone number to a WhatsApp chat id, or null if not on WhatsApp. */
  resolvePhone(phone: string): Promise<string | null>;
  send(chatId: string, text: string): Promise<void>;
  /** Message to the user's "Message yourself" chat. */
  notifySelf(text: string): Promise<void>;
  /** Short confirmation back to the assistant. */
  replyToAssistant(text: string): Promise<void>;
  /** Desktop notification / app badge for pending approvals. */
  onChange(): void;
  activity(text: string): void;
  now?: () => number;
}

export class SendAsMe {
  private now: () => number;
  constructor(public data: SendAsMeData, private d: SendAsMeDeps) {
    this.now = d.now ?? Date.now;
  }

  private record(r: Omit<SendRequest, 'id'>): SendRequest {
    const req = { ...r, id: this.data.nextId++ };
    this.data.requests.unshift(req);
    if (this.data.requests.length > KEEP) this.data.requests.length = KEEP;
    this.d.onChange();
    return req;
  }

  private sentLastHour() {
    const since = this.now() - HOUR;
    return this.data.requests.filter((r) => r.status === 'sent' && (r.decidedAt ?? r.createdAt) >= since).length;
  }

  private async resolve(to: string): Promise<{ chat: ChatInfo | null; chatId: string | null; problem?: string }> {
    const chats = this.d.chats();
    const digits = to.replace(/[\s()-]/g, '');
    if (/^\+?\d{7,15}$/.test(digits)) {
      const jid = `${digits.replace(/^\+/, '')}@s.whatsapp.net`;
      const known = chats.find((c) => c.id === jid);
      if (known) return { chat: known, chatId: jid };
      const resolved = await this.d.resolvePhone(digits).catch(() => null);
      if (!resolved) return { chat: null, chatId: null, problem: `${to} is not on WhatsApp` };
      return { chat: chats.find((c) => c.id === resolved) ?? null, chatId: resolved };
    }
    const name = to.trim().toLowerCase();
    const hits = chats.filter((c) => c.name.trim().toLowerCase() === name);
    if (hits.length === 1) return { chat: hits[0], chatId: hits[0].id };
    if (hits.length > 1) return { chat: null, chatId: null, problem: `more than one chat is called "${to}"; use a phone number instead` };
    return { chat: null, chatId: null, problem: `no chat called "${to}"` };
  }

  /** A command block from the assistant. `sentAt` is when the assistant sent it. */
  async handleCommand(cmd: Command, sentAt: number, source: SendRequest['source']) {
    const s = this.d.settings();
    const base = { createdAt: this.now(), source, chatId: null as string | null, chatName: cmd.to, text: cmd.message };
    const refuse = async (reason: string, extra: Partial<SendRequest> = {}) => {
      const r = this.record({ ...base, ...extra, status: 'refused', reason, decidedAt: this.now() });
      this.d.activity(`Refused a send-as-me request to ${r.chatName}: ${reason}`);
      await this.d.replyToAssistant(`Request #${r.id} to ${r.chatName} was refused: ${reason}.`);
      return r;
    };

    if (!s.sendAsMe.enabled) return refuse('send-as-me is turned off');
    if (this.now() - sentAt > LATE_MS) return refuse('it arrived more than 30 minutes late, so it was not sent');

    const { chat, chatId, problem } = await this.resolve(cmd.to);
    if (!chatId) return refuse(problem ?? 'unknown chat');
    const named = { chatId, chatName: chat?.name ?? cmd.to };

    // A quoted or repeated request must not send twice.
    const dup = this.data.requests.find((r) =>
      r.chatId === chatId && r.text === cmd.message && (r.status === 'sent' || r.status === 'pending') && this.now() - r.createdAt < EXPIRY_MS);
    if (dup) return dup;

    const mode = chat?.sendMode ?? 'off';
    if (mode === 'off') return refuse('this chat is not on the allowed list', named);
    if (this.sentLastHour() >= s.sendAsMe.hourlyLimit) return refuse(`the limit of ${s.sendAsMe.hourlyLimit} messages an hour was reached`, named);

    if (mode === 'auto') {
      const r = this.record({ ...base, ...named, status: 'pending' });
      await this.deliver(r, false);
      return r;
    }

    const r = this.record({ ...base, ...named, status: 'pending' });
    this.d.activity(`Your assistant asked to send a message to ${r.chatName}. Waiting for your approval.`);
    await this.d.notifySelf(
      `🤖 Your assistant wants to send this to ${r.chatName}:\n\n"${r.text}"\n\nReply YES ${r.id} to send it, or NO ${r.id} to refuse. This expires in 24 hours.`,
    ).catch(() => {});
    await this.d.replyToAssistant(`Request #${r.id} to ${r.chatName} is waiting for approval.`);
    return r;
  }

  private async deliver(r: SendRequest, approved: boolean) {
    try {
      await this.d.send(r.chatId!, r.text);
      r.status = 'sent';
      r.decidedAt = this.now();
      this.d.activity(`Sent a message to ${r.chatName} for your assistant${approved ? ' (you approved it)' : ''}.`);
      await this.d.replyToAssistant(`Request #${r.id} to ${r.chatName} was ${approved ? 'approved and ' : ''}sent.`);
    } catch (e) {
      r.status = 'failed';
      r.reason = (e as Error).message;
      r.decidedAt = this.now();
      this.d.activity(`Could not send a message to ${r.chatName}: ${r.reason}`);
      await this.d.replyToAssistant(`Request #${r.id} to ${r.chatName} could not be sent (${r.reason}).`).catch(() => {});
    }
    this.d.onChange();
  }

  /** The user's decision, from the "Message yourself" chat or the app. */
  async decide(id: number, yes: boolean): Promise<string> {
    this.expire();
    const r = this.data.requests.find((x) => x.id === id);
    if (!r) return `There is no request ${id}.`;
    if (r.status !== 'pending') return `Request ${id} is already ${r.status}.`;
    if (!yes) {
      r.status = 'rejected';
      r.decidedAt = this.now();
      this.d.onChange();
      this.d.activity(`You refused a message to ${r.chatName}.`);
      await this.d.replyToAssistant(`Request #${r.id} to ${r.chatName} was refused by the user.`).catch(() => {});
      return `OK, request ${id} will not be sent.`;
    }
    const limit = this.d.settings().sendAsMe.hourlyLimit;
    if (this.sentLastHour() >= limit) return `The limit of ${limit} messages an hour was reached. Try again later.`;
    await this.deliver(r, true);
    return (r.status as SendRequest['status']) === 'sent' ? `Sent to ${r.chatName}.` : `Could not send: ${r.reason}`;
  }

  /** A message the user typed in their "Message yourself" chat. */
  async handleSelfMessage(text: string, sentAt: number): Promise<string | null> {
    const a = parseApproval(text);
    if (!a) return null;
    if (this.now() - sentAt > LATE_MS) return null;
    return this.decide(a.id, a.yes);
  }

  expire() {
    let changed = false;
    for (const r of this.data.requests) {
      if (r.status === 'pending' && this.now() - r.createdAt > EXPIRY_MS) {
        r.status = 'expired';
        r.decidedAt = this.now();
        changed = true;
        void this.d.replyToAssistant(`Request #${r.id} to ${r.chatName} expired without approval.`).catch(() => {});
      }
    }
    if (changed) this.d.onChange();
  }

  pending() {
    return this.data.requests.filter((r) => r.status === 'pending');
  }
}

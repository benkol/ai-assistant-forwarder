// Turns a raw Baileys WAMessage into a ForwardItem (plain data).
// Kept free of Baileys imports so it is easy to test.

import type { ChatKind, ForwardItem, MediaKind } from '../../shared/types.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

const WRAPPERS = [
  'ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension',
  'documentWithCaptionMessage', 'editedMessage', 'deviceSentMessage', 'futureProofMessage',
];

export function unwrap(m: any): any {
  let cur = m;
  for (let depth = 0; depth < 6 && cur; depth++) {
    const w = WRAPPERS.find((k) => cur[k]?.message);
    if (!w) break;
    cur = cur[w].message;
  }
  return cur;
}

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'video/mp4': 'mp4', 'video/3gpp': '3gp', 'video/quicktime': 'mov',
  'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/amr': 'amr',
  'application/pdf': 'pdf',
};

export function extFor(mimetype: string, fileName?: string): string {
  const fromName = fileName?.match(/\.([a-z0-9]{1,8})$/i)?.[1];
  if (fromName) return fromName.toLowerCase();
  const base = mimetype.split(';')[0].trim().toLowerCase();
  return EXT[base] ?? base.split('/')[1]?.replace(/[^a-z0-9]/g, '').slice(0, 8) ?? 'bin';
}

function toMs(ts: any): number {
  const n = typeof ts === 'number' ? ts : Number(ts?.low ?? ts ?? 0);
  return n < 1e12 ? n * 1000 : n;
}

function quotedText(q: any): string {
  const m = unwrap(q);
  if (!m) return '';
  if (typeof m.conversation === 'string') return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  for (const [k, label] of [
    ['imageMessage', 'photo'], ['videoMessage', 'video'], ['audioMessage', 'audio'],
    ['documentMessage', 'document'], ['stickerMessage', 'sticker'], ['locationMessage', 'location'],
  ] as const) {
    if (m[k]) return m[k].caption ? `[${label}] ${m[k].caption}` : `[${label}]`;
  }
  const poll = m.pollCreationMessage ?? m.pollCreationMessageV2 ?? m.pollCreationMessageV3;
  if (poll) return `[poll] ${poll.name}`;
  return '[message]';
}

export interface NormalizeContext {
  chatId: string;
  chatName: string;
  chatKind: ChatKind;
  /** Canonical sender id (phone form when known) */
  senderId: string;
  senderName: string;
  /** Look up a display name for a jid (for quoted replies). */
  nameOf(jid: string): string | undefined;
}

export interface Normalized {
  item: ForwardItem;
  /** Set when the item has a file that must be downloaded. */
  mediaExt?: string;
}

export function normalize(msg: any, ctx: NormalizeContext): Normalized | null {
  const raw = msg?.message;
  if (!raw) return null;
  const m = unwrap(raw);
  if (!m) return null;

  const base: ForwardItem = {
    key: `${ctx.chatId}|${msg.key?.id}`,
    msgId: String(msg.key?.id ?? ''),
    chatId: ctx.chatId,
    chatName: ctx.chatName,
    chatKind: ctx.chatKind,
    senderName: ctx.senderName,
    senderPhone: ctx.senderId.endsWith('@s.whatsapp.net') ? `+${ctx.senderId.split('@')[0]}` : undefined,
    fromMe: !!msg.key?.fromMe,
    timestamp: toMs(msg.messageTimestamp),
    kind: 'text',
  };

  // Edits and deletions come as protocol messages.
  const proto = m.protocolMessage;
  if (proto) {
    if (proto.type === 14 && proto.editedMessage) {
      const t = quotedText(proto.editedMessage);
      return { item: { ...base, key: `${base.key}|edit`, kind: 'edit', text: t } };
    }
    if (proto.type === 0) return { item: { ...base, kind: 'deleted' } };
    return null; // key shares, history notices, disappearing-message settings…
  }

  const inner = Object.values(m).find((v: any) => v && typeof v === 'object' && v.contextInfo) as any;
  const ci = inner?.contextInfo;
  if (ci?.quotedMessage) {
    const qs = ci.participant ? ctx.nameOf(ci.participant) : undefined;
    base.quoted = { sender: qs, text: quotedText(ci.quotedMessage) };
  }

  if (typeof m.conversation === 'string' && m.conversation) return { item: { ...base, text: m.conversation } };
  if (m.extendedTextMessage) return { item: { ...base, text: m.extendedTextMessage.text ?? '' } };

  if (m.locationMessage || m.liveLocationMessage) {
    const l = m.locationMessage ?? m.liveLocationMessage;
    return {
      item: {
        ...base, kind: 'location', text: l.caption || undefined,
        location: { lat: Number(l.degreesLatitude), lng: Number(l.degreesLongitude), name: l.name || undefined, address: l.address || undefined, live: !!m.liveLocationMessage },
      },
    };
  }

  const poll = m.pollCreationMessage ?? m.pollCreationMessageV2 ?? m.pollCreationMessageV3;
  if (poll) {
    return {
      item: {
        ...base, kind: 'poll',
        poll: { question: poll.name ?? '', options: (poll.options ?? []).map((o: any) => o.optionName ?? ''), multi: (poll.selectableOptionsCount ?? 0) !== 1 },
      },
    };
  }

  if (m.contactMessage || m.contactsArrayMessage) {
    const list = m.contactMessage ? [m.contactMessage] : (m.contactsArrayMessage.contacts ?? []);
    const phones = list.flatMap((c: any) => [...String(c.vcard ?? '').matchAll(/TEL[^:]*:([+\d\s()-]+)/g)].map((x) => x[1].trim()));
    const name = list.map((c: any) => c.displayName).filter(Boolean).join(', ') || 'a contact';
    return { item: { ...base, kind: 'contact', contact: { name, phones } } };
  }

  const mediaKeys: [string, MediaKind][] = [
    ['imageMessage', 'image'], ['videoMessage', 'video'], ['audioMessage', 'audio'],
    ['documentMessage', 'document'], ['stickerMessage', 'sticker'],
  ];
  for (const [k, kind0] of mediaKeys) {
    const mm = m[k];
    if (!mm) continue;
    const kind: MediaKind = k === 'audioMessage' && mm.ptt ? 'voice' : kind0;
    const mimetype = String(mm.mimetype ?? 'application/octet-stream');
    const size = Number(mm.fileLength?.low ?? mm.fileLength ?? 0) || undefined;
    return {
      item: {
        ...base, kind: 'media', text: mm.caption || undefined,
        media: { kind, fileName: mm.fileName ?? '', mimetype, size },
      },
      mediaExt: extFor(mimetype, mm.fileName),
    };
  }

  // Reactions, poll votes, call notices and similar are not forwarded.
  return null;
}

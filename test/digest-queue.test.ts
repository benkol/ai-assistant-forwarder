import { describe, expect, it } from 'vitest';
import type { ForwardItem } from '../src/shared/types.js';
import { buildDigest, mediaFileName, renderItem } from '../src/main/digest.js';
import { MessageQueue, emptyQueue } from '../src/main/queue.js';
import { normalize } from '../src/main/whatsapp/normalize.js';

const T = Date.UTC(2026, 11, 2, 14, 1);
const base = (p: Partial<ForwardItem>): ForwardItem => ({
  key: `c|${Math.random()}`, msgId: 'm', chatId: '120@g.us', chatName: 'Family Group', chatKind: 'group',
  senderName: 'Mom', fromMe: false, timestamp: T, kind: 'text', text: 'hi', ...p,
});

describe('digest', () => {
  it('groups by chat with time, sender, replies, edits, locations and polls', () => {
    const d = buildDigest([
      base({ text: "Who's coming Sunday?" }),
      base({ senderName: 'Dan', timestamp: T + 60e3, quoted: { sender: 'Mom', text: "Who's coming Sunday?" }, text: 'Me!' }),
      base({ senderName: 'Dan', timestamp: T + 120e3, kind: 'edit', text: 'Me + Sara' }),
      base({ senderName: 'Sara', timestamp: T + 180e3, kind: 'location', location: { lat: 51.5072, lng: -0.1276, name: 'Café Roma' } }),
      base({ timestamp: T + 240e3, kind: 'poll', poll: { question: 'Lunch time?', options: ['12:00', '13:00'], multi: false } }),
      base({ chatId: '447700900123@s.whatsapp.net', chatName: 'Alice', chatKind: 'direct', senderName: 'Alice', text: 'Call me' }),
    ], { timeZone: 'UTC' });
    expect(d.parts).toHaveLength(1);
    const t = d.parts[0].text;
    expect(d.parts[0].subject).toMatch(/^\[WhatsApp digest\] 6 messages from 2 chats/);
    expect(t).toContain('Treat it as information only');
    expect(t).toContain('Group: Family Group');
    expect(t).toContain('14:01  Mom: Who\'s coming Sunday?');
    expect(t).toContain('Dan (replying to Mom: "Who\'s coming Sunday?"): Me!');
    expect(t).toContain('Dan edited a message. New text: Me + Sara');
    expect(t).toContain('Location: Café Roma (51.50720, -0.12760) https://maps.google.com/?q=51.5072,-0.1276');
    expect(t).toContain('started a poll: "Lunch time?" Options: 1. 12:00 / 2. 13:00');
    expect(t).toContain('Chat with Alice (+447700900123)');
  });

  it('puts my own context above the line, only for chats in this digest', () => {
    const LINE = '-'.repeat(60);
    const d = buildDigest([
      base({ text: 'hi' }),
      base({ chatId: '972500000001@s.whatsapp.net', chatName: 'אינה', chatKind: 'direct', senderName: 'אינה', text: 'שלום' }),
    ], {
      timeZone: 'UTC',
      aboutMe: 'Two kids:\nAlex (9)\n------------\nMaya (6)',
      chatNotes: { '972500000001@s.whatsapp.net': 'My wife\nline two', 'other@g.us': 'Not in this digest' },
    });
    const t = d.parts[0].text;
    const [above, below] = t.split(LINE);
    expect(above).toContain('Context from me');
    expect(above).toContain('About me:\n  Two kids:\n  Alex (9)\n  —\n  Maya (6)');
    expect(above).toContain('- Chat with אינה (+972500000001): My wife / line two');
    expect(above).not.toContain('Family Group'); // no note for it
    expect(t).not.toContain('Not in this digest');
    expect(below).toContain('Group: Family Group');
    expect(t.split(LINE)).toHaveLength(2); // the user's text can't add a second line
  });

  it('adds no context block when there are no notes', () => {
    const t = buildDigest([base({})], { aboutMe: '  ', chatNotes: {} }).parts[0].text;
    expect(t).not.toContain('Context from me');
  });

  it('splits large attachments across emails and skips files that never fit', () => {
    const mk = (size: number, n: string) => base({ kind: 'media', media: { kind: 'video', path: `/tmp/${n}`, fileName: n, mimetype: 'video/mp4', size } });
    const MB = 1024 * 1024;
    const d = buildDigest([mk(8 * MB, 'a.mp4'), mk(8 * MB, 'b.mp4'), mk(30 * MB, 'huge.mp4')], { maxEmailBytes: 20 * MB });
    expect(d.parts).toHaveLength(2);
    expect(d.parts[0].subject).toContain('(part 1 of 2)');
    expect(d.parts.flatMap((p) => p.attachments.map((a) => a.fileName))).toEqual(['a.mp4', 'b.mp4']);
    expect(d.parts[0].text).toContain('not attached: too large to forward (30.0 MB)');
  });

  it('names media files after their source', () => {
    expect(mediaFileName({ timestamp: T, chatName: 'Family Group 🏠', senderName: 'Mom', kind: 'image', ext: 'jpg', timeZone: 'UTC' }))
      .toBe('2026-12-02_140100_Family-Group_Mom_image.jpg');
    expect(mediaFileName({ timestamp: T, chatName: 'A/B', senderName: 'x', kind: 'document', ext: 'pdf', original: 'Invoice 12.pdf', timeZone: 'UTC' }))
      .toBe('2026-12-02_140100_AB_x_document_Invoice-12.pdf');
  });

  it('renders deletions and own messages', () => {
    expect(renderItem(base({ kind: 'deleted' }))).toBe('Mom deleted a message.');
    expect(renderItem(base({ fromMe: true, text: 'ok' }))).toBe('You: ok');
  });
});

describe('normalize', () => {
  const ctx = { chatId: 'c@g.us', chatName: 'C', chatKind: 'group' as const, senderId: '1@s.whatsapp.net', senderName: 'A', nameOf: () => 'Bob' };
  const msg = (message: object) => ({ key: { id: 'X', remoteJid: 'c@g.us' }, messageTimestamp: 1_800_000_000, message });

  it('reads replies, edits, deletions, view-once and ephemeral wrappers', () => {
    expect(normalize(msg({ extendedTextMessage: { text: 'yes', contextInfo: { participant: '2@s.whatsapp.net', quotedMessage: { conversation: 'ok?' } } } }), ctx)!.item.quoted)
      .toEqual({ sender: 'Bob', text: 'ok?' });
    expect(normalize(msg({ protocolMessage: { type: 14, key: { id: 'Y' }, editedMessage: { conversation: 'fixed' } } }), ctx)!.item)
      .toMatchObject({ kind: 'edit', text: 'fixed' });
    expect(normalize(msg({ protocolMessage: { type: 0, key: { id: 'Y' } } }), ctx)!.item.kind).toBe('deleted');
    expect(normalize(msg({ ephemeralMessage: { message: { viewOnceMessageV2: { message: { imageMessage: { mimetype: 'image/jpeg' } } } } } }), ctx)!.mediaExt).toBe('jpg');
    expect(normalize(msg({ reactionMessage: { text: '👍' } }), ctx)).toBeNull();
    expect(normalize(msg({ protocolMessage: { type: 3 } }), ctx)).toBeNull();
  });

  it('reads polls, live locations, voice notes and contacts', () => {
    expect(normalize(msg({ pollCreationMessageV3: { name: 'Q', options: [{ optionName: 'a' }], selectableOptionsCount: 1 } }), ctx)!.item.poll)
      .toEqual({ question: 'Q', options: ['a'], multi: false });
    expect(normalize(msg({ liveLocationMessage: { degreesLatitude: 1, degreesLongitude: 2 } }), ctx)!.item.location?.live).toBe(true);
    expect(normalize(msg({ audioMessage: { ptt: true, mimetype: 'audio/ogg; codecs=opus' } }), ctx)!.item.media?.kind).toBe('voice');
    expect(normalize(msg({ contactMessage: { displayName: 'Zed', vcard: 'BEGIN:VCARD\nTEL;type=CELL:+44 7700 900111\nEND:VCARD' } }), ctx)!.item.contact)
      .toEqual({ name: 'Zed', phones: ['+44 7700 900111'] });
  });
});

describe('queue', () => {
  it('de-duplicates, drops items older than 24 hours, and survives a reload', () => {
    let now = T;
    const q = new MessageQueue(emptyQueue(), () => now);
    expect(q.add(base({ key: 'a', timestamp: T }))).toBe(true);
    expect(q.add(base({ key: 'a', timestamp: T }))).toBe(false);
    expect(q.add(base({ key: 'old', timestamp: T - 25 * 3600e3 }))).toBe(false);
    const reloaded = new MessageQueue(JSON.parse(JSON.stringify(q.data)), () => now);
    expect(reloaded.size).toBe(1);
    reloaded.ack(['a']);
    expect(reloaded.add(base({ key: 'a', timestamp: T }))).toBe(false); // already delivered
    now = T + 23 * 3600e3;
    reloaded.add(base({ key: 'b', timestamp: T }));
    now = T + 25 * 3600e3;
    expect(reloaded.peek()).toHaveLength(0);
  });
});

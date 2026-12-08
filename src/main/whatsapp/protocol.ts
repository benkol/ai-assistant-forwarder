// Messages between the main process and the WhatsApp worker.

import type { ChatInfo, ForwardItem, LinkState } from '../../shared/types.js';

export interface WorkerConfig {
  mediaDir: string;
  /** Canonical chat ids whose messages should be forwarded. */
  selected: string[];
  /** Chats never forwarded (e.g. the assistant's own WhatsApp chat). */
  excluded: string[];
  /** Chat whose incoming messages are commands from the assistant (Instinct over WhatsApp). */
  assistantChat: string | null;
  timeZone?: string;
}

export type WorkerEvent =
  | { type: 'link'; state: LinkState; code?: number; detail?: string }
  | { type: 'qr'; qr: string | null }
  | { type: 'pairing-code'; code: string | null; error?: string }
  | { type: 'me'; name?: string; phone?: string }
  | { type: 'unlinked' }
  | { type: 'auth-save'; data: string }
  | { type: 'alias'; lid: string; pn: string }
  | { type: 'chats'; chats: Pick<ChatInfo, 'id' | 'name' | 'kind' | 'phone' | 'lastMessageAt'>[] }
  | { type: 'item'; item: ForwardItem }
  | { type: 'self-message'; text: string; timestamp: number; msgId: string }
  | { type: 'assistant-message'; text: string; timestamp: number; msgId: string }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; msg: string };

export type WorkerRequest =
  | { method: 'start'; auth: string | null; aliases: Record<string, string>; config: WorkerConfig }
  | { method: 'config'; config: WorkerConfig }
  | { method: 'send-text'; jid: string; text: string }
  | { method: 'send-file'; jid: string; path: string; fileName: string; mimetype: string; caption?: string }
  | { method: 'check-number'; phone: string }
  | { method: 'pair-phone'; phone: string | null }
  | { method: 'unlink' }
  | { method: 'stop' };

export interface RequestEnvelope { kind: 'req'; id: number; req: WorkerRequest }
export interface ResponseEnvelope { kind: 'res'; id: number; ok: boolean; result?: unknown; error?: string }
export interface EventEnvelope { kind: 'event'; event: WorkerEvent }

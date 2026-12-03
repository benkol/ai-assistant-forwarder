// The common interface every assistant adapter implements.
// Adding an assistant = one new file in this folder + one line in index.ts + an icon (see README).

import type { AssistantInfo, Settings } from '../../shared/types.js';
import type { Digest } from '../digest.js';
import type { EmailTransport } from '../transports/mail.js';
import type { WhatsAppApi } from '../whatsapp/client.js';

export interface AdapterContext {
  settings: Settings;
  /** Throws if the user has not signed in to email. */
  email(): EmailTransport;
  whatsapp: WhatsAppApi;
}

/** Where send-as-me commands from this assistant come from. */
export type ReplySource =
  | { kind: 'email'; from: string }
  | { kind: 'whatsapp'; jid: string }
  | null;

export interface AssistantAdapter {
  info: AssistantInfo;
  /** Checks the setup fields; returns a plain-language problem or null. */
  validate(fields: Record<string, string>): string | null;
  /** Sends one digest (all parts). */
  deliver(digest: Digest, ctx: AdapterContext): Promise<void>;
  /** Sends a short plain message to the assistant (confirmations, test). */
  notify(subject: string, text: string, ctx: AdapterContext): Promise<void>;
  replySource(settings: Settings): ReplySource;
  /** WhatsApp chat that belongs to the assistant: never forwarded. */
  whatsappJid?: string;
  /** What the user pastes into their assistant once. */
  teachPrompt(settings: Settings, opts: { sendAsMe: boolean }): string;
  /** Where to paste it, in plain words. */
  teachWhere: string;
}

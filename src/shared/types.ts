// Types shared by the main process, the WhatsApp worker and the UI.

export type AssistantId = 'instinct' | 'muse' | 'grok' | 'duet' | 'dots' | 'spark';
export type EmailProvider = 'google' | 'microsoft';
export type SendMode = 'off' | 'ask' | 'auto';
export type ChatKind = 'group' | 'direct';

export type SetupStep = 'welcome' | 'whatsapp' | 'assistant' | 'connect' | 'chats' | 'test' | 'done';
export const SETUP_STEPS: SetupStep[] = ['welcome', 'whatsapp', 'assistant', 'connect', 'chats', 'test', 'done'];

export interface Settings {
  setupStep: SetupStep;
  setupComplete: boolean;
  assistantId: AssistantId | null;
  /** Values the user typed for the chosen assistant, e.g. { address: "me@mail.instinct.com" }. */
  assistantFields: Record<string, string>;
  /** Only Instinct offers a choice; everyone else uses email. */
  deliveryChannel: 'email' | 'whatsapp';
  email: {
    provider: EmailProvider | null;
    address: string | null;
    /** The user granted inbox access (needed to read replies and tidy the Sent folder). */
    extendedAccess: boolean;
  };
  digestIntervalMin: number;
  paused: boolean;
  startAtLogin: boolean;
  alertsDesktop: boolean;
  alertsEmail: boolean;
  sendAsMe: { enabled: boolean; hourlyLimit: number };
  tidySentFolder: boolean;
  /** Free text about the user (family, names, ages), sent above the line in every digest. */
  aboutMe: string;
}

export const DEFAULT_SETTINGS: Settings = {
  setupStep: 'welcome',
  setupComplete: false,
  assistantId: null,
  assistantFields: {},
  deliveryChannel: 'email',
  email: { provider: null, address: null, extendedAccess: false },
  digestIntervalMin: 5,
  paused: false,
  startAtLogin: true,
  alertsDesktop: true,
  alertsEmail: true,
  sendAsMe: { enabled: false, hourlyLimit: 10 },
  tidySentFolder: false,
  aboutMe: '',
};

export interface ChatInfo {
  /** Canonical id: phone-number form (@s.whatsapp.net) when known, else @lid, or @g.us for groups. */
  id: string;
  name: string;
  kind: ChatKind;
  phone?: string;
  selected: boolean;
  sendMode: SendMode;
  lastMessageAt?: number;
  /** The user's own note on who this chat is, e.g. "My wife". Sent above the line in digests. */
  note?: string;
}

export type MediaKind = 'image' | 'video' | 'audio' | 'voice' | 'document' | 'sticker';

/** One WhatsApp message, already turned into plain data the digest can render. */
export interface ForwardItem {
  /** `${chatId}|${msgId}`: unique key for de-duplication. */
  key: string;
  msgId: string;
  chatId: string;
  chatName: string;
  chatKind: ChatKind;
  senderName: string;
  senderPhone?: string;
  fromMe: boolean;
  /** Milliseconds since epoch. */
  timestamp: number;
  kind: 'text' | 'media' | 'location' | 'poll' | 'edit' | 'deleted' | 'contact' | 'other';
  text?: string;
  quoted?: { sender?: string; text: string };
  location?: { lat: number; lng: number; name?: string; address?: string; live?: boolean };
  poll?: { question: string; options: string[]; multi: boolean };
  contact?: { name: string; phones: string[] };
  media?: {
    kind: MediaKind;
    /** Absolute path of the downloaded file in the media cache, if download worked. */
    path?: string;
    /** Name the file gets when forwarded; includes the source. */
    fileName: string;
    mimetype: string;
    size?: number;
    error?: string;
  };
}

export type LinkState = 'unlinked' | 'linking' | 'connecting' | 'connected' | 'reconnecting';

export interface HealthState {
  link: LinkState;
  /** When the current outage (not connected) began, ms. */
  downSince: number | null;
  /** An outage alert was sent for the current outage. Only "down" alerts set this. */
  outageReported: boolean;
  lastReminderAt: number | null;
  lastError?: string;
}

export interface SendRequest {
  id: number;
  createdAt: number;
  source: 'email' | 'whatsapp';
  chatId: string | null;
  chatName: string;
  text: string;
  status: 'pending' | 'sent' | 'refused' | 'rejected' | 'expired' | 'failed';
  reason?: string;
  decidedAt?: number;
}

export interface ActivityEntry {
  at: number;
  kind: 'digest' | 'test' | 'send' | 'alert' | 'error' | 'info';
  text: string;
}

/** Everything the UI needs, pushed from main on every change. */
export interface AppState {
  settings: Settings;
  health: HealthState;
  qr: string | null;
  /** Linking by typing a code on the phone. `phone` is set while that mode is chosen. */
  pairing: { code: string | null; phone?: string; error?: string };
  me:{ name?: string; phone?: string } | null;
  chats: ChatInfo[];
  queueCount: number;
  nextDigestAt: number | null;
  requests: SendRequest[];
  activity: ActivityEntry[];
  assistants: AssistantInfo[];
  version: string;
  update: { status: 'idle' | 'checking' | 'available' | 'downloaded' | 'error'; version?: string };
  oauthConfigured: { google: boolean; microsoft: boolean };
}

export interface AssistantField {
  key: string;
  label: string;
  placeholder: string;
  help: string;
  /** Lower-case domain the address must end with, when known for sure. */
  domain?: string;
}

export interface AssistantInfo {
  id: AssistantId;
  name: string;
  maker: string;
  tagline: string;
  color: string;
  status: 'available' | 'coming-soon';
  fields: AssistantField[];
  canReply: boolean;
  offersWhatsAppDelivery: boolean;
  setupHelp: string[];
}

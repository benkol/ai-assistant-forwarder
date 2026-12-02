// Instinct: each user has their own address at @mail.instinct.com. Digests go
// there by email. As a last resort (in settings) they can instead be forwarded
// into the Instinct WhatsApp chat, which sends from the user's own account and
// carries more risk of a WhatsApp ban.
//
// Instinct talks to the user over WhatsApp from +1 650 870 2892, so its
// send-as-me commands are read from that chat on the user's account.

import type { AssistantInfo } from '../../shared/types.js';
import { assistantAddress, basePrompt, commandPrompt, deliverByEmail, notifyByEmail, validateAddress } from './common.js';
import type { AssistantAdapter } from './types.js';

export const INSTINCT_JID = '16508702892@s.whatsapp.net';

const info: AssistantInfo = {
  id: 'instinct',
  name: 'Instinct',
  maker: 'Instinct',
  tagline: 'A personal assistant you text, which runs errands for you.',
  color: '#7C3AED',
  status: 'available',
  canReply: true,
  offersWhatsAppDelivery: true,
  fields: [{
    key: 'address',
    label: "Instinct's email address for you",
    placeholder: 'yourname@mail.instinct.com',
    domain: 'mail.instinct.com',
    help: 'Every Instinct user has their own address ending in @mail.instinct.com. If you don\'t know yours, ask Instinct: "What is your email address?"',
  }],
  setupHelp: [],
};

export const instinct: AssistantAdapter = {
  info,
  whatsappJid: INSTINCT_JID,
  teachWhere: 'Open your WhatsApp chat with Instinct (+1 650 870 2892) and paste this message.',

  validate(fields) {
    return validateAddress(info.fields[0], fields.address);
  },

  async deliver(digest, ctx) {
    if (ctx.settings.deliveryChannel !== 'whatsapp') return deliverByEmail(assistantAddress(ctx.settings), digest, ctx);
    for (const part of digest.parts) {
      await ctx.whatsapp.request({ method: 'send-text', jid: INSTINCT_JID, text: `${part.subject}\n\n${part.text}` });
      for (const a of part.attachments) {
        await ctx.whatsapp.request({ method: 'send-file', jid: INSTINCT_JID, path: a.path, fileName: a.fileName, mimetype: a.mimetype }, 180_000);
      }
    }
  },

  async notify(subject, text, ctx) {
    if (ctx.settings.deliveryChannel === 'whatsapp') {
      await ctx.whatsapp.request({ method: 'send-text', jid: INSTINCT_JID, text: `${subject}\n\n${text}` });
      return;
    }
    return notifyByEmail(assistantAddress(ctx.settings), subject, text, ctx);
  },

  replySource: () => ({ kind: 'whatsapp', jid: INSTINCT_JID }),

  teachPrompt(s, o) {
    let p = basePrompt(s, 'Instinct');
    if (s.deliveryChannel === 'whatsapp') {
      p = p.replace(
        /Emails from .*? whose subject starts with "\[WhatsApp digest\]" are/,
        'Messages I send you in this chat that start with "[WhatsApp digest]" are',
      );
    } else {
      p += `\n\nThese emails arrive at ${assistantAddress(s) || 'your @mail.instinct.com address'}. Please treat them as forwarded WhatsApp messages from me.`;
    }
    if (o.sendAsMe) p += '\n' + commandPrompt('send me a WhatsApp message in this chat');
    return p;
  },
};

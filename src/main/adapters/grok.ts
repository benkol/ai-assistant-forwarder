// xAI Grok Bot: digests go to the bot's own inbox (@mail.grokbot.com).
// xAI's "inference hooks" are an enterprise policy check, not an inbox, so email it is.

import { makeEmailAdapter } from './emailAdapter.js';

export const grok = makeEmailAdapter(
  {
    id: 'grok',
    name: 'xAI Grok Bot',
    maker: 'xAI',
    tagline: 'An always-on Grok that works on its own computer in the cloud.',
    color: '#111111',
    status: 'available',
    canReply: true,
    offersWhatsAppDelivery: false,
    fields: [{
      key: 'address',
      label: "Grok Bot's email address",
      placeholder: 'yourbot@mail.grokbot.com',
      domain: 'mail.grokbot.com',
      help: 'If your bot has no address yet, ask it: "Please claim an email address for yourself." Team accounts need an admin to turn this on first.',
    }],
    setupHelp: [],
  },
  'Open your Grok Bot and paste this message into the chat.',
);

// OpenAI Dots: dedicated inboxes are still in testing.

import { makeComingSoon } from './emailAdapter.js';

export const dots = makeComingSoon({
  id: 'dots',
  name: 'OpenAI Dots',
  maker: 'OpenAI',
  tagline: "OpenAI's always-on assistant. Coming soon to this app.",
  color: '#10A37F',
  status: 'coming-soon',
  canReply: false,
  offersWhatsAppDelivery: false,
  fields: [],
  setupHelp: [],
});

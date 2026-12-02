// Claude Duet: no confirmed way to receive messages from another app yet.

import { makeComingSoon } from './emailAdapter.js';

export const duet = makeComingSoon({
  id: 'duet',
  name: 'Claude Duet',
  maker: 'Anthropic',
  tagline: "Anthropic's proactive agent. Coming soon to this app.",
  color: '#D97757',
  status: 'coming-soon',
  canReply: false,
  offersWhatsAppDelivery: false,
  fields: [],
  setupHelp: [],
});

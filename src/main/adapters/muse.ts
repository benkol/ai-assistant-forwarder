// Meta Muse: digests go to the user's Muse Mail address (@muse.ai). Meta is
// rolling it out in "supported markets"; a user reported it working on a free plan
// (checked 16 Dec 2026; no official country or plan list found). Muse only trusts
// mail from addresses the user has
// verified, so setup asks the user to verify the address they sign in with.

import { makeEmailAdapter } from './emailAdapter.js';

export const muse = makeEmailAdapter(
  {
    id: 'muse',
    name: 'Meta Muse',
    maker: 'Meta',
    tagline: "Meta's personal agent that gets things done for you.",
    color: '#0866FF',
    status: 'available',
    offersWhatsAppDelivery: false,
    fields: [{
      key: 'address',
      label: "Muse's email address",
      placeholder: 'yourname@muse.ai',
      domain: 'muse.ai',
      help: 'If Muse has no address yet, ask it in chat: "Set up an email address for yourself." Choose the name carefully, because it can\'t be changed later. Muse email may not be available in every country yet.',
    }],
    setupHelp: [
      'In Muse\'s mail settings, add the email address you sign in with here, then confirm it with the code Muse emails you. Otherwise Muse treats your forwarded messages as coming from a stranger.',
    ],
  },
  'Open a chat with Muse in the Muse app and paste this message.',
);

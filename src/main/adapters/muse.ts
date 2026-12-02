// Meta Muse: digests go to the user's Muse Mail address (@muse.ai, paid plans,
// US and Canada at launch). Muse only trusts mail from addresses the user has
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
    canReply: true,
    offersWhatsAppDelivery: false,
    fields: [{
      key: 'address',
      label: "Muse's email address",
      placeholder: 'yourname@muse.ai',
      domain: 'muse.ai',
      help: 'Open the Muse app and go to Mail to see the address you picked. Muse Mail needs a paid Muse plan.',
    }],
    setupHelp: [
      'In the Muse app, open Mail and add the email address you will sign in with below as one of your verified addresses. Muse ignores email from addresses that are not verified.',
    ],
  },
  'Open a chat with Muse in the Muse app and paste this message.',
);

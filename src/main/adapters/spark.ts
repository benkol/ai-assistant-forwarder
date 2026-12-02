// Google Gemini Spark: digests go to Spark's own email address, shown in the
// Gemini app's Spark settings. The exact address format is not documented, so
// we only check that it looks like an email address.

import { makeEmailAdapter } from './emailAdapter.js';

export const spark = makeEmailAdapter(
  {
    id: 'spark',
    name: 'Google Gemini Spark',
    maker: 'Google',
    tagline: "Google's 24/7 agent that works across Gmail, Docs and more.",
    color: '#1A73E8',
    status: 'available',
    canReply: true,
    offersWhatsAppDelivery: false,
    fields: [{
      key: 'address',
      label: "Spark's email address",
      placeholder: 'the address shown in Gemini → Settings → Spark',
      help: 'Open the Gemini app, go to Settings, then Spark. Its email address is listed there. Spark is not available in the EU, the UK, Switzerland or Nigeria.',
    }],
    setupHelp: [],
  },
  'Open Gemini, start a Spark task, and paste this message.',
);

// A complete adapter for assistants that take digests by email and reply by email.

import type { AssistantInfo } from '../../shared/types.js';
import { assistantAddress, basePrompt, commandPrompt, deliverByEmail, notifyByEmail, validateAddress } from './common.js';
import type { AssistantAdapter } from './types.js';

export function makeEmailAdapter(info: AssistantInfo, teachWhere: string): AssistantAdapter {
  const field = info.fields[0];
  return {
    info,
    teachWhere,
    validate: (fields) => validateAddress(field, fields[field.key]),
    deliver: (digest, ctx) => deliverByEmail(assistantAddress(ctx.settings), digest, ctx),
    notify: (subject, text, ctx) => notifyByEmail(assistantAddress(ctx.settings), subject, text, ctx),
    replySource: (s) => (info.canReply && assistantAddress(s) ? { kind: 'email', from: assistantAddress(s) } : null),
    teachPrompt: (s, o) =>
      basePrompt(s, info.name) +
      (o.sendAsMe ? '\n' + commandPrompt(`send an email to ${s.email.address ?? 'me'}`) : ''),
  };
}

/** Placeholder for assistants that have no way to receive digests yet. */
export function makeComingSoon(info: AssistantInfo): AssistantAdapter {
  const no = async () => { throw new Error(`${info.name} is not supported yet`); };
  return {
    info,
    teachWhere: '',
    validate: () => `${info.name} is coming soon.`,
    deliver: no,
    notify: no,
    replySource: () => null,
    teachPrompt: () => '',
  };
}

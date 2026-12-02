// The list of assistants, in the order the setup screen shows them.

import type { AssistantId } from '../../shared/types.js';
import { dots } from './dots.js';
import { duet } from './duet.js';
import { grok } from './grok.js';
import { instinct } from './instinct.js';
import { muse } from './muse.js';
import { spark } from './spark.js';
import type { AssistantAdapter } from './types.js';

export const ADAPTERS: AssistantAdapter[] = [instinct, muse, grok, spark, duet, dots];

export function adapterFor(id: AssistantId | null): AssistantAdapter | null {
  return ADAPTERS.find((a) => a.info.id === id) ?? null;
}

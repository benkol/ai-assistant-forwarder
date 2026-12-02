// The pending-message queue. Persisted so a restart loses nothing.
//
// Messages delivered while the PC was off arrive as messages.upsert type
// "append". We accept them, de-duplicate by message key, and skip anything
// older than 24 hours.

import type { ForwardItem } from '../shared/types.js';

export const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const SEEN_KEEP_MS = 3 * 24 * 60 * 60 * 1000;

export interface QueueData {
  pending: ForwardItem[];
  /** key -> timestamp first seen; remembers delivered items so a replay is ignored. */
  seen: Record<string, number>;
}

export const emptyQueue = (): QueueData => ({ pending: [], seen: {} });

export class MessageQueue {
  constructor(public data: QueueData, private now: () => number = Date.now) {}

  /** Returns true if the item was added. */
  add(item: ForwardItem): boolean {
    const now = this.now();
    if (now - item.timestamp > MAX_AGE_MS) return false;
    if (this.data.seen[item.key]) return false;
    this.data.seen[item.key] = now;
    this.data.pending.push(item);
    return true;
  }

  get size() {
    return this.data.pending.length;
  }

  /** Items to put in the next digest (oldest first), with stale ones dropped. */
  peek(): ForwardItem[] {
    const now = this.now();
    this.data.pending = this.data.pending.filter((i) => now - i.timestamp <= MAX_AGE_MS);
    return [...this.data.pending].sort((a, b) => a.timestamp - b.timestamp);
  }

  /** Remove items once they were delivered. */
  ack(keys: string[]) {
    const done = new Set(keys);
    this.data.pending = this.data.pending.filter((i) => !done.has(i.key));
    this.prune();
  }

  /** Move pending items from an old chat id to a new one (LID -> phone number). */
  renameChat(fromId: string, toId: string) {
    for (const i of this.data.pending) if (i.chatId === fromId) i.chatId = toId;
  }

  private prune() {
    const cutoff = this.now() - SEEN_KEEP_MS;
    for (const [k, t] of Object.entries(this.data.seen)) if (t < cutoff) delete this.data.seen[k];
  }
}

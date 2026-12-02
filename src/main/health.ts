// Connection health and outage alerts.
//
// Rules:
// - Unlinked: alert right away. Disconnected: alert after 30 minutes.
// - While the outage lasts, remind once a day.
// - When it is fixed, send exactly one all-clear.
// - Only "down" alerts mark the outage as reported. (The prototype also marked
//   its all-clear as an outage and then emailed the user every minute.)

import type { HealthState, LinkState } from '../shared/types.js';

export const DOWN_AFTER_MS = 30 * 60 * 1000;
export const REMIND_EVERY_MS = 24 * 60 * 60 * 1000;

export type AlertKind = 'down' | 'unlinked' | 'reminder' | 'all-clear';

export const emptyHealth = (): HealthState => ({ link: 'unlinked', downSince: null, outageReported: false, lastReminderAt: null });

export interface HealthDeps {
  alert(kind: AlertKind, text: string): Promise<void>;
  /** Alerts only make sense after setup. */
  active(): boolean;
  now?: () => number;
  onChange(): void;
}

export function trayColor(link: LinkState): 'green' | 'yellow' | 'red' {
  if (link === 'connected') return 'green';
  if (link === 'connecting' || link === 'reconnecting') return 'yellow';
  return 'red';
}

export class HealthMonitor {
  private now: () => number;
  constructor(public state: HealthState, private d: HealthDeps) {
    this.now = d.now ?? Date.now;
  }

  async setLink(link: LinkState, error?: string) {
    const prev = this.state.link;
    this.state.link = link;
    if (error) this.state.lastError = error;
    if (link === 'connected') {
      const wasReported = this.state.outageReported;
      this.state.downSince = null;
      this.state.outageReported = false;
      this.state.lastReminderAt = null;
      this.state.lastError = undefined;
      if (wasReported && this.d.active()) {
        await this.d.alert('all-clear', 'WhatsApp is connected again. Your chats are being forwarded to your assistant as usual.').catch(() => {});
      }
    } else if (this.state.downSince === null) {
      this.state.downSince = this.now();
    }
    if (prev !== link) this.d.onChange();
    await this.tick();
  }

  async tick() {
    if (!this.d.active()) return;
    const s = this.state;
    if (s.link === 'connected' || s.downSince === null) return;
    const now = this.now();
    if (!s.outageReported) {
      const unlinked = s.link === 'unlinked';
      if (!unlinked && now - s.downSince < DOWN_AFTER_MS) return;
      s.outageReported = true;
      s.lastReminderAt = now;
      this.d.onChange();
      await this.d.alert(
        unlinked ? 'unlinked' : 'down',
        unlinked
          ? 'WhatsApp was unlinked from AI Assistant Forwarder, so nothing is being forwarded. Open the app on your computer and scan the code again to fix it.'
          : 'AI Assistant Forwarder has not been able to reach WhatsApp for over 30 minutes. Check that your computer is on and connected to the internet. It keeps trying by itself.',
      ).catch(() => {});
      return;
    }
    if (s.lastReminderAt !== null && now - s.lastReminderAt >= REMIND_EVERY_MS) {
      s.lastReminderAt = now;
      this.d.onChange();
      await this.d.alert('reminder', 'Reminder: AI Assistant Forwarder is still not connected to WhatsApp, so nothing is being forwarded. Open the app on your computer to fix it.').catch(() => {});
    }
  }
}

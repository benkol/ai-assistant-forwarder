import { describe, expect, it } from 'vitest';
import { emptyHealth, HealthMonitor, type AlertKind } from '../src/main/health.js';

describe('health alerts', () => {
  function mk() {
    let now = 0;
    const alerts: AlertKind[] = [];
    const h = new HealthMonitor(emptyHealth(), { active: () => true, alert: async (k) => { alerts.push(k); }, onChange: () => {}, now: () => now });
    return { h, alerts, at: (t: number) => { now = t; } };
  }
  const MIN = 60e3;

  it('alerts after 30 minutes down, reminds daily, and sends exactly one all-clear', async () => {
    const { h, alerts, at } = mk();
    await h.setLink('connected');
    at(0); await h.setLink('reconnecting');
    at(29 * MIN); await h.tick();
    expect(alerts).toEqual([]);
    at(31 * MIN); await h.tick();
    for (let t = 32; t < 120; t++) { at(t * MIN); await h.tick(); }
    expect(alerts).toEqual(['down']);
    at(31 * MIN + 24 * 60 * MIN); await h.tick();
    expect(alerts).toEqual(['down', 'reminder']);
    at(2000 * MIN); await h.setLink('connected');
    for (let t = 2001; t < 2100; t++) { at(t * MIN); await h.tick(); }
    expect(alerts).toEqual(['down', 'reminder', 'all-clear']);
    expect(h.state.outageReported).toBe(false);
  });

  it('alerts right away when unlinked, and stays quiet for short blips', async () => {
    const { h, alerts, at } = mk();
    await h.setLink('connected');
    at(MIN); await h.setLink('reconnecting');
    at(5 * MIN); await h.setLink('connected');
    expect(alerts).toEqual([]);
    at(6 * MIN); await h.setLink('unlinked');
    expect(alerts).toEqual(['unlinked']);
  });
});

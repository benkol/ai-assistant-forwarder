// Main-process side of the WhatsApp worker: starts it, restarts it if it
// crashes, and turns request/response messages into promises.

import { EventEmitter } from 'node:events';
import type { EventEnvelope, ResponseEnvelope, WorkerEvent, WorkerRequest } from './protocol.js';

export interface WorkerHandle {
  postMessage(m: unknown): void;
  on(ev: 'message', cb: (m: unknown) => void): void;
  on(ev: 'exit', cb: (code: number) => void): void;
  kill(): void;
}

export interface WhatsAppApi {
  request<T = unknown>(req: WorkerRequest, timeoutMs?: number): Promise<T>;
  onEvent(cb: (e: WorkerEvent) => void): void;
}

export class WhatsAppClient implements WhatsAppApi {
  private worker: WorkerHandle | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; timer: NodeJS.Timeout }>();
  private events = new EventEmitter();
  private restarts = 0;
  private stopping = false;
  /** The last start request, replayed after a crash. */
  lastStart: (() => WorkerRequest) | null = null;

  constructor(private spawn: () => WorkerHandle) {}

  onEvent(cb: (e: WorkerEvent) => void) {
    this.events.on('event', cb);
  }

  private ensure(): WorkerHandle {
    if (this.worker) return this.worker;
    const w = this.spawn();
    w.on('message', (m: unknown) => {
      const env = m as EventEnvelope | ResponseEnvelope;
      if (env?.kind === 'event') this.events.emit('event', env.event);
      else if (env?.kind === 'res') {
        const p = this.pending.get(env.id);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(env.id);
        if (env.ok) p.resolve(env.result);
        else p.reject(new Error(env.error ?? 'WhatsApp worker error'));
      }
    });
    w.on('exit', (code: number) => {
      this.worker = null;
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('WhatsApp worker stopped')); }
      this.pending.clear();
      if (this.stopping) return;
      this.events.emit('event', { type: 'log', level: 'error', msg: `WhatsApp worker exited (${code}); restarting` } satisfies WorkerEvent);
      this.events.emit('event', { type: 'link', state: 'reconnecting' } satisfies WorkerEvent);
      const delay = Math.min(60_000, 2000 * 2 ** this.restarts++);
      setTimeout(() => {
        if (this.lastStart && !this.stopping) void this.request(this.lastStart()).catch(() => {});
      }, delay);
    });
    this.worker = w;
    return w;
  }

  request<T = unknown>(req: WorkerRequest, timeoutMs = 60_000): Promise<T> {
    if (req.method === 'start') {
      this.stopping = false;
      this.restarts = 0;
    }
    const w = this.ensure();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('WhatsApp did not answer in time'));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      w.postMessage({ kind: 'req', id, req });
    });
  }

  async shutdown() {
    this.stopping = true;
    if (!this.worker) return;
    try { await this.request({ method: 'stop' }, 3000); } catch { /* ignore */ }
    this.worker?.kill();
    this.worker = null;
  }
}

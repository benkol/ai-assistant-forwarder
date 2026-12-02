import { useEffect, useRef, useState } from 'react';
import type { AppState } from '../shared/types';

interface Bridge {
  getState(): Promise<AppState>;
  action(name: string, ...args: unknown[]): Promise<unknown>;
  onState(cb: (s: AppState) => void): () => void;
}

declare global {
  interface Window { aaf: Bridge }
}

export const api = window.aaf;

export function act<T = unknown>(name: string, ...args: unknown[]): Promise<T> {
  return api.action(name, ...args) as Promise<T>;
}

/** Live app state, pushed from the main process. No polling. */
export function useAppState(): AppState | null {
  const [s, set] = useState<AppState | null>(null);
  useEffect(() => {
    void api.getState().then(set);
    return api.onState(set);
  }, []);
  return s;
}

/**
 * Local form state that follows the saved value only while the user has not
 * changed it. Pushed updates never overwrite unsaved edits.
 */
export function useDraft<T>(saved: T): [T, (v: T) => void, { dirty: boolean; reset(): void; markSaved(): void }] {
  const [value, setValue] = useState<T>(saved);
  const dirty = useRef(false);
  const savedKey = JSON.stringify(saved);
  useEffect(() => {
    if (!dirty.current) setValue(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);
  return [
    value,
    (v: T) => { dirty.current = true; setValue(v); },
    {
      get dirty() { return dirty.current; },
      reset: () => { dirty.current = false; setValue(saved); },
      markSaved: () => { dirty.current = false; },
    },
  ];
}

/** Runs an async action, tracking busy state and a friendly error message. */
export function useRunner() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(cleanError(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

export function cleanError(e: unknown): string {
  const m = (e as Error)?.message ?? String(e);
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

export function timeAgo(ts: number) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ts).toLocaleDateString();
}

// Persistent storage.
//
// - Plain JSON (atomic write: temp file + rename) for settings and app state.
// - Encrypted blobs for secrets (WhatsApp login, OAuth tokens). Encryption is
//   injected: in the app it is Electron safeStorage, which uses Windows DPAPI.

import fs from 'node:fs';
import path from 'node:path';

export interface Cipher {
  available(): Promise<boolean>;
  encrypt(plain: string): Promise<Buffer>;
  /** `reencrypt`: the data should be saved again, encrypted with a newer key. */
  decrypt(data: Buffer): Promise<{ result: string; reencrypt?: boolean }>;
}

export function writeFileAtomic(file: string, data: string | Buffer) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

export class JsonFile<T> {
  private timer: NodeJS.Timeout | null = null;
  constructor(private file: string, private fallback: () => T) {}

  load(): T {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      return { ...this.fallback(), ...JSON.parse(raw) };
    } catch {
      return this.fallback();
    }
  }

  save(value: T) {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    writeFileAtomic(this.file, JSON.stringify(value, null, 1));
  }

  /** Coalesce frequent writes. */
  saveSoon(get: () => T, ms = 400) {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.save(get());
    }, ms);
  }

  flush(get: () => T) {
    if (this.timer) this.save(get());
  }
}

/**
 * Encrypted secrets. Encryption is asynchronous, so `load()` decrypts every
 * secret once at startup and `get()` reads from memory. `set()` and `delete()`
 * change memory at once and write to disk in order, in the background;
 * `flush()` waits for those writes (call it before quitting).
 */
export class SecretStore {
  private cache = new Map<string, string>();
  private loaded = false;
  private writes: Promise<void> = Promise.resolve();

  constructor(private dir: string, private cipher: Cipher) {
    fs.mkdirSync(dir, { recursive: true });
  }

  private file(name: string) {
    return path.join(this.dir, `${name}.bin`);
  }

  async load() {
    if (this.loaded) return;
    let names: string[] = [];
    try { names = fs.readdirSync(this.dir).filter((f) => f.endsWith('.bin')).map((f) => f.slice(0, -4)); } catch { /* no folder yet */ }
    for (const name of names) {
      if (this.cache.has(name)) continue; // set() before load() wins
      try {
        const { result, reencrypt } = await this.cipher.decrypt(fs.readFileSync(this.file(name)));
        this.cache.set(name, result);
        if (reencrypt) void this.set(name, result).catch(() => {});
      } catch { /* unreadable, e.g. from another Windows account: treat as missing */ }
    }
    this.loaded = true;
  }

  get(name: string): string | null {
    if (!this.loaded && !this.cache.has(name) && fs.existsSync(this.file(name))) {
      throw new Error(`Secret "${name}" was read before load()`);
    }
    return this.cache.get(name) ?? null;
  }

  /** Resolves once the secret is on disk; rejects if it could not be encrypted. */
  set(name: string, value: string): Promise<void> {
    this.cache.set(name, value);
    return this.queue(async () => {
      if (this.cache.get(name) !== value) return; // a newer set() or delete() replaced it
      if (!(await this.cipher.available())) throw new Error('Windows secure storage is not available');
      const data = await this.cipher.encrypt(value);
      if (this.cache.get(name) === value) writeFileAtomic(this.file(name), data);
    });
  }

  delete(name: string): Promise<void> {
    this.cache.delete(name);
    return this.queue(async () => {
      if (this.cache.has(name)) return;
      try { fs.unlinkSync(this.file(name)); } catch { /* already gone */ }
    });
  }

  /** Waits for every pending write. */
  flush(): Promise<void> {
    return this.writes;
  }

  private queue(job: () => Promise<void>): Promise<void> {
    const p = this.writes.then(job);
    this.writes = p.catch(() => {});
    return p;
  }
}

/** For tests only: "encryption" that just tags the data. */
export const testCipher: Cipher = {
  available: async () => true,
  encrypt: async (s) => Buffer.from(`TEST:${s}`, 'utf8'),
  decrypt: async (b) => {
    const s = b.toString('utf8');
    if (!s.startsWith('TEST:')) throw new Error('bad blob');
    return { result: s.slice(5) };
  },
};

// Persistent storage.
//
// - Plain JSON (atomic write: temp file + rename) for settings and app state.
// - Encrypted blobs for secrets (WhatsApp login, OAuth tokens). Encryption is
//   injected: in the app it is Electron safeStorage, which uses Windows DPAPI.

import fs from 'node:fs';
import path from 'node:path';

export interface Cipher {
  available(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(data: Buffer): string;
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

export class SecretStore {
  constructor(private dir: string, private cipher: Cipher) {
    fs.mkdirSync(dir, { recursive: true });
  }

  private file(name: string) {
    return path.join(this.dir, `${name}.bin`);
  }

  get(name: string): string | null {
    try {
      return this.cipher.decrypt(fs.readFileSync(this.file(name)));
    } catch {
      return null;
    }
  }

  set(name: string, value: string) {
    if (!this.cipher.available()) throw new Error('Windows secure storage is not available');
    writeFileAtomic(this.file(name), this.cipher.encrypt(value));
  }

  delete(name: string) {
    try { fs.unlinkSync(this.file(name)); } catch { /* already gone */ }
  }
}

/** For tests only: "encryption" that just tags the data. */
export const testCipher: Cipher = {
  available: () => true,
  encrypt: (s) => Buffer.from(`TEST:${s}`, 'utf8'),
  decrypt: (b) => {
    const s = b.toString('utf8');
    if (!s.startsWith('TEST:')) throw new Error('bad blob');
    return s.slice(5);
  },
};

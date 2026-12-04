import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SecretStore, testCipher, type Cipher } from '../src/main/store.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aaf-store-'));

describe('SecretStore (async encryption)', () => {
  it('saves encrypted and reads it back after a restart', async () => {
    const dir = tmp();
    const a = new SecretStore(dir, testCipher);
    await a.load();
    await a.set('oauth', 'token-1');
    expect(fs.readFileSync(path.join(dir, 'oauth.bin'), 'utf8')).toBe('TEST:token-1');

    const b = new SecretStore(dir, testCipher);
    expect(() => b.get('oauth')).toThrow(/before load/);
    await b.load();
    expect(b.get('oauth')).toBe('token-1');
    expect(b.get('missing')).toBeNull();
  });

  it('keeps the last value when saves overlap, and delete wins over an earlier save', async () => {
    const dir = tmp();
    const s = new SecretStore(dir, testCipher);
    await s.load();
    void s.set('wa', 'one');
    void s.set('wa', 'two');
    expect(s.get('wa')).toBe('two'); // memory updates at once
    void s.set('gone', 'x');
    void s.delete('gone');
    await s.flush();
    expect(fs.readFileSync(path.join(dir, 'wa.bin'), 'utf8')).toBe('TEST:two');
    expect(fs.existsSync(path.join(dir, 'gone.bin'))).toBe(false);
  });

  it('re-encrypts secrets when the cipher asks for it, and skips unreadable ones', async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'old.bin'), 'OLD:secret');
    fs.writeFileSync(path.join(dir, 'broken.bin'), 'garbage');
    const rotating: Cipher = {
      available: async () => true,
      encrypt: async (v) => Buffer.from(`NEW:${v}`),
      decrypt: async (b) => {
        const t = b.toString();
        if (t.startsWith('OLD:')) return { result: t.slice(4), reencrypt: true };
        if (t.startsWith('NEW:')) return { result: t.slice(4) };
        throw new Error('bad blob');
      },
    };
    const s = new SecretStore(dir, rotating);
    await s.load();
    expect(s.get('old')).toBe('secret');
    expect(s.get('broken')).toBeNull();
    await s.flush();
    expect(fs.readFileSync(path.join(dir, 'old.bin'), 'utf8')).toBe('NEW:secret');
  });

  it('rejects a save when Windows secure storage is unavailable, without writing anything', async () => {
    const dir = tmp();
    const s = new SecretStore(dir, { ...testCipher, available: async () => false });
    await s.load();
    await expect(s.set('wa', 'x')).rejects.toThrow(/secure storage is not available/);
    expect(fs.existsSync(path.join(dir, 'wa.bin'))).toBe(false);
    await s.set('wa', 'y').catch(() => {}); // the queue keeps working after a failure
    await expect(s.flush()).resolves.toBeUndefined();
  });
});

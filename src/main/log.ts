// Small rotating file logger, plus console scrubbing.
//
// libsignal (used by Baileys) prints whole session objects, including private
// keys, through console.info / console.warn. We silence console.info entirely
// and strip every non-string argument from warn / error before it is written.

import fs from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_FILES = 5;

export interface Logger {
  info(msg: string): void;
  warn(msg: string): void;
  error(msg: string): void;
}

/** Turn console arguments into one safe line: strings and numbers only. */
export function scrubArgs(args: unknown[]): string {
  return args
    .map((a) => {
      if (typeof a === 'string') return redact(a);
      if (typeof a === 'number' || typeof a === 'boolean') return String(a);
      if (a instanceof Error) return redact(`${a.name}: ${a.message}`);
      return '[object]';
    })
    .join(' ')
    .slice(0, 2000);
}

/** Remove long base64/hex runs that may be key material, and bearer tokens. */
export function redact(s: string): string {
  return s
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/g, '$1[redacted]')
    .replace(/\b(access_token|refresh_token|code|client_secret)=([^&\s]+)/gi, '$1=[redacted]')
    .replace(/[A-Za-z0-9+/]{40,}={0,2}/g, '[redacted]')
    .replace(/\b[0-9a-f]{48,}\b/gi, '[redacted]');
}

export class FileLogger implements Logger {
  private file: string;
  private size = 0;

  constructor(private dir: string, name = 'app') {
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, `${name}.log`);
    try {
      this.size = fs.statSync(this.file).size;
    } catch {
      this.size = 0;
    }
  }

  info(msg: string) { this.write('INFO', msg); }
  warn(msg: string) { this.write('WARN', msg); }
  error(msg: string) { this.write('ERROR', msg); }

  private write(level: string, msg: string) {
    const line = `${new Date().toISOString()} ${level} ${redact(msg)}\n`;
    try {
      if (this.size + line.length > MAX_BYTES) this.rotate();
      fs.appendFileSync(this.file, line);
      this.size += Buffer.byteLength(line);
    } catch {
      // Logging must never crash the app.
    }
  }

  private rotate() {
    for (let i = MAX_FILES - 1; i >= 1; i--) {
      const from = i === 1 ? this.file : `${this.file}.${i - 1}`;
      const to = `${this.file}.${i}`;
      try {
        if (fs.existsSync(from)) fs.renameSync(from, to);
      } catch { /* ignore */ }
    }
    this.size = 0;
  }
}

export const nullLogger: Logger = { info() {}, warn() {}, error() {} };

/** Replace console methods so nothing secret reaches stdout or our log files. */
export function installConsoleScrubber(log: Logger) {
  console.info = () => {};
  console.debug = () => {};
  console.log = () => {};
  console.trace = () => {};
  console.warn = (...args: unknown[]) => log.warn(scrubArgs(args));
  console.error = (...args: unknown[]) => log.error(scrubArgs(args));
}

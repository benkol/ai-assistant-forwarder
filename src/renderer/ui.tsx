import { useState, type ReactNode } from 'react';
import type { AssistantInfo, LinkState } from '../shared/types';
import { act } from './api';

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange(v: boolean): void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled}
      className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)}
    >
      <span className="knob" />
    </button>
  );
}

/** Each assistant's own site icon, bundled in images/assistants (the CSP blocks remote images). */
const LOGO_FILES: Partial<Record<AssistantInfo['id'], string>> = {
  instinct: 'instinct.png', muse: 'muse.svg', grok: 'grok.svg', spark: 'spark.png', duet: 'duet.svg', dots: 'dots.png',
};
/** Icons that already are a filled square; the others get a white tile with some padding. */
const FULL_BLEED = new Set<AssistantInfo['id']>(['instinct', 'grok']);

export function AssistantLogo({ a, size = 44 }: { a: Pick<AssistantInfo, 'id' | 'name' | 'color'>; size?: number }) {
  const [broken, setBroken] = useState(false);
  const file = LOGO_FILES[a.id];
  if (file && !broken) {
    return (
      <span className={`logo image ${FULL_BLEED.has(a.id) ? 'bleed' : ''}`} style={{ width: size, height: size, padding: FULL_BLEED.has(a.id) ? 0 : Math.round(size * 0.14) }} aria-hidden>
        <img src={`images/assistants/${file}`} alt="" onError={() => setBroken(true)} />
      </span>
    );
  }
  // Fallback: a coloured tile with the product's first letter.
  const letters = a.name.replace(/^(Meta|xAI|Claude|OpenAI|Google( Gemini)?)\s+/, '').slice(0, 1);
  return (
    <span className="logo" style={{ background: a.color, width: size, height: size, fontSize: size * 0.45 }} aria-hidden>
      {letters}
    </span>
  );
}

const LINK_TEXT: Record<LinkState, string> = {
  connected: 'Connected',
  connecting: 'Connecting…',
  reconnecting: 'Reconnecting…',
  linking: 'Not linked yet',
  unlinked: 'Not linked',
};

export function StatusPill({ link, paused }: { link: LinkState; paused?: boolean }) {
  const color = link === 'connected' ? 'green' : link === 'connecting' || link === 'reconnecting' ? 'yellow' : 'red';
  return (
    <span className={`pill ${color}`}>
      <span className="dot" /> WhatsApp: {LINK_TEXT[link]}{paused ? ' · Paused' : ''}
    </span>
  );
}

export function CopyBox({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="copybox">
      <pre tabIndex={0}>{text}</pre>
      <button
        className="btn primary"
        onClick={async () => { await act('copy', text); setDone(true); setTimeout(() => setDone(false), 2000); }}
      >
        {done ? '✓ Copied' : label}
      </button>
    </div>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'warn' | 'error' | 'ok'; children: ReactNode }) {
  return <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : undefined}>{children}</div>;
}

export function Field({ label, help, children }: { label: string; help?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span className="label">{label}</span>
      {children}
      {help && <span className="help">{help}</span>}
    </label>
  );
}

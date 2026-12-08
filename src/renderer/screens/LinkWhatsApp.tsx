import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import type { AppState } from '../../shared/types';
import { act, useRunner } from '../api';
import { Notice } from '../ui';

function Qr({ value }: { value: string }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    void QRCode.toString(value, { type: 'svg', margin: 1, errorCorrectionLevel: 'L' }).then(setSvg);
  }, [value]);
  return <div className="qr" aria-label="QR code to scan with WhatsApp" dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** "ABCD1234" → "ABCD-1234", the way WhatsApp shows it on the phone. */
const formatCode = (c: string) => (c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c);

function PhoneLink({ s, onQr }: { s: AppState; onQr(): void }) {
  const [phone, setPhone] = useState(s.pairing.phone ? `+${s.pairing.phone}` : '');
  const [editing, setEditing] = useState(!s.pairing.phone);
  const run = useRunner();
  const { code, error } = s.pairing;
  const link = s.health.link;

  const request = (number: string) => run.run(async () => {
    const r = await act<{ ok: boolean; error?: string }>('linkWithPhone', number);
    if (!r.ok) throw new Error(r.error ?? 'Could not get a code');
    setEditing(false);
  });

  if (editing || !s.pairing.phone) {
    return (
      <form className="pair-form" onSubmit={(e) => { e.preventDefault(); void request(phone); }}>
        <label className="label" htmlFor="pair-phone">Your WhatsApp phone number</label>
        <input id="pair-phone" type="tel" dir="ltr" autoFocus placeholder="+972 54 123 4567" value={phone} onChange={(e) => setPhone(e.target.value)} />
        <span className="help">Include the country code, for example +972 for Israel or +44 for the UK.</span>
        {run.error && <Notice kind="error">{run.error}</Notice>}
        <button className="btn primary" disabled={run.busy || phone.replace(/\D/g, '').length < 8}>
          {run.busy ? <><span className="spinner" /> Getting a code…</> : 'Get a code'}
        </button>
        <button type="button" className="btn link small" onClick={onQr}>Scan a QR code instead</button>
      </form>
    );
  }

  return (
    <div className="pair-panel">
      {code ? (
        <>
          <p className="muted small">Type this code on your phone:</p>
          <div className="pair-code" aria-label={`Code: ${code.split('').join(' ')}`}>{formatCode(code)}</div>
          <p className="muted small">It changes every few minutes. Always use the one shown here. Your phone will list this computer as <em>Chrome (Windows)</em>.</p>
        </>
      ) : error ? (
        <>
          <Notice kind="error">{error}</Notice>
          <button className="btn primary" disabled={run.busy} onClick={() => void request(phone)}>Try again</button>
        </>
      ) : link === 'unlinked' ? (
        <>
          <p>The code timed out.</p>
          <button className="btn primary" disabled={run.busy} onClick={() => void request(phone)}>Get a new code</button>
        </>
      ) : (
        <div className="qr-placeholder short"><span className="spinner" /> Getting a code…</div>
      )}
      {run.error && <Notice kind="error">{run.error}</Notice>}
      <p className="small">
        For <span dir="ltr">{phone}</span> · <button className="btn link small" onClick={() => setEditing(true)}>Change number</button>
      </p>
      <button className="btn link small" onClick={onQr}>Scan a QR code instead</button>
    </div>
  );
}

export function LinkWhatsApp({ s, onDone }: { s: AppState; onDone?: () => void }) {
  const link = s.health.link;
  const [started, setStarted] = useState(false);
  const [byPhone, setByPhone] = useState(!!s.pairing.phone);

  useEffect(() => {
    if (link === 'unlinked' && !started && !byPhone) {
      setStarted(true);
      void act('startWhatsApp');
    }
  }, [link, started, byPhone]);

  if (link === 'connected') {
    return (
      <div className="stack">
        <Notice kind="ok">
          <strong>✅ WhatsApp is linked</strong>
          {s.me?.phone ? <> to {s.me.name ? `${s.me.name} (${s.me.phone})` : s.me.phone}</> : null}.
        </Notice>
        <p className="muted">This computer now appears under <em>Linked devices</em> on your phone. Your phone does not need to stay on.</p>
        {onDone && <div className="actions"><button className="btn primary" onClick={onDone}>Continue</button></div>}
      </div>
    );
  }

  const backToQr = () => {
    setByPhone(false);
    void act('linkWithPhone', null);
  };

  return (
    <div className="link-grid">
      <div>
        <ol className="steps-list">
          <li>Open <strong>WhatsApp</strong> on your phone.</li>
          <li>
            <strong>iPhone:</strong> tap <em>Settings</em> (bottom right).<br />
            <strong>Android:</strong> tap the <em>⋮</em> menu (top right).
          </li>
          <li>Tap <strong>Linked devices</strong>, then <strong>Link a device</strong>.</li>
          {byPhone
            ? <li>Unlock your phone if it asks, tap <strong>Link with phone number instead</strong> at the bottom, and type the code from this screen.</li>
            : <li>Unlock your phone if it asks, then point it at the code on this screen.</li>}
        </ol>
        <img className="illustration" src="images/link-device.svg" alt="On your phone: Settings, then Linked devices, then Link a device" />
        <p className="muted small">This works like WhatsApp on a computer. The app only reads the chats you pick in a later step.</p>
      </div>
      <div className="qr-panel">
        {byPhone ? (
          <PhoneLink s={s} onQr={backToQr} />
        ) : (
          <>
            {s.qr ? (
              <>
                <Qr value={s.qr} />
                <p className="muted small">The code refreshes by itself every few seconds. That's normal.</p>
              </>
            ) : link === 'connecting' || link === 'reconnecting' ? (
              <div className="qr-placeholder"><span className="spinner" /> Connecting to WhatsApp…</div>
            ) : link === 'linking' ? (
              <div className="qr-placeholder"><span className="spinner" /> Getting a code…</div>
            ) : (
              <div className="qr-placeholder">
                <p>The code timed out.</p>
                <button className="btn primary" onClick={() => void act('startWhatsApp')}>Show a new code</button>
              </div>
            )}
            <button className="btn link small" onClick={() => setByPhone(true)}>Can't scan? Link with phone number instead</button>
          </>
        )}
      </div>
    </div>
  );
}

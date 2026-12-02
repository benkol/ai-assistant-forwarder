import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import type { AppState } from '../../shared/types';
import { act } from '../api';
import { Notice } from '../ui';

function Qr({ value }: { value: string }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    void QRCode.toString(value, { type: 'svg', margin: 1, errorCorrectionLevel: 'L' }).then(setSvg);
  }, [value]);
  return <div className="qr" aria-label="QR code to scan with WhatsApp" dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function LinkWhatsApp({ s, onDone }: { s: AppState; onDone?: () => void }) {
  const link = s.health.link;
  const [started, setStarted] = useState(false);

  useEffect(() => {
    if (link === 'unlinked' && !started) {
      setStarted(true);
      void act('startWhatsApp');
    }
  }, [link, started]);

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
          <li>Unlock your phone if it asks, then point it at the code on this screen.</li>
        </ol>
        <img className="illustration" src="images/link-device.svg" alt="On your phone: Settings, then Linked devices, then Link a device" />
        <p className="muted small">This works like WhatsApp on a computer. The app only reads the chats you pick in a later step.</p>
      </div>
      <div className="qr-panel">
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
      </div>
    </div>
  );
}

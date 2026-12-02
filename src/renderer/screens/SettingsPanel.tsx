import { useState } from 'react';
import type { AppState } from '../../shared/types';
import { act, timeAgo, useDraft, useRunner } from '../api';
import { EmailSignIn } from './Connect';
import { Field, Notice, Switch } from '../ui';

export function SettingsPanel({ s, onRerunSetup }: { s: AppState; onRerunSetup(): void }) {
  const st = s.settings;
  const [interval, setInterval_, draft] = useDraft(String(st.digestIntervalMin));
  const cleanup = useRunner();
  const [cleaned, setCleaned] = useState<number | null>(null);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const set = (patch: object) => void act('updateSettings', patch);

  return (
    <div className="stack">
      <section className="panel">
        <h4>Forwarding</h4>
        <div className="row">
          <Field label="Send new messages every" help="Messages are collected and sent together. Nothing is sent when there's nothing new.">
            <span className="row tight">
              <input type="number" min={1} max={240} value={interval} onChange={(e) => setInterval_(e.target.value)} className="short" />
              <span>minutes</span>
            </span>
          </Field>
          <button className="btn" disabled={!draft.dirty} onClick={() => { set({ digestIntervalMin: Number(interval) }); draft.markSaved(); }}>Save</button>
        </div>
        <div className="setting"><span>Pause forwarding</span><Switch on={st.paused} onChange={(v) => set({ paused: v })} label="Pause forwarding" /></div>
        <div className="setting"><span>Start when I sign in to Windows</span><Switch on={st.startAtLogin} onChange={(v) => set({ startAtLogin: v })} label="Start at login" /></div>
      </section>

      <section className="panel">
        <h4>Alerts when WhatsApp stops working</h4>
        <p className="muted">You get an alert if WhatsApp is unlinked, or can't connect for more than 30 minutes, then a daily reminder, and one message when it works again.</p>
        <div className="setting"><span>Show a notification on this computer</span><Switch on={st.alertsDesktop} onChange={(v) => set({ alertsDesktop: v })} label="Desktop alerts" /></div>
        <div className="setting"><span>Email me{st.email.address ? ` at ${st.email.address}` : ''}</span><Switch on={st.alertsEmail} onChange={(v) => set({ alertsEmail: v })} label="Email alerts" /></div>
      </section>

      <section className="panel">
        <h4>Email account</h4>
        <EmailSignIn s={s} />
        {st.email.provider === 'microsoft' && <p className="muted small">Outlook doesn't keep copies of the app's emails in Sent Items.</p>}
        {st.email.provider === 'google' && (
          <>
            <div className="setting">
              <span>Keep my Sent folder tidy<span className="help">Moves the app's own emails from Sent to Bin. Needs permission to manage your Gmail.</span></span>
              <Switch on={st.tidySentFolder} onChange={(v) => {
                if (v && !st.email.extendedAccess) void act('signIn', 'google', true).then(() => set({ tidySentFolder: true }));
                else set({ tidySentFolder: v });
              }} label="Tidy Sent folder" />
            </div>
            {st.email.extendedAccess && (
              <div className="actions left">
                <button className="btn" disabled={cleanup.busy} onClick={() => void cleanup.run(async () => setCleaned(await act<number>('cleanupSent')))}>
                  Clean up older digest emails in Sent
                </button>
                {cleaned !== null && <span className="ok-text">✓ Moved {cleaned} to Bin</span>}
              </div>
            )}
            {cleanup.error && <Notice kind="error">{cleanup.error}</Notice>}
          </>
        )}
      </section>

      <section className="panel">
        <h4>WhatsApp</h4>
        <p>{s.me?.phone ? <>Linked to <strong>{s.me.name ? `${s.me.name} (${s.me.phone})` : s.me.phone}</strong>.</> : 'Not linked.'}</p>
        {s.health.lastError && s.health.link !== 'connected' && <p className="muted small">Last problem: {s.health.lastError}{s.health.downSince ? `, since ${timeAgo(s.health.downSince)}` : ''}</p>}
        {!confirmUnlink ? (
          <button className="btn danger" onClick={() => setConfirmUnlink(true)} disabled={s.health.link === 'unlinked'}>Unlink WhatsApp…</button>
        ) : (
          <Notice kind="warn">
            <p>Unlink WhatsApp from this computer? Nothing will be forwarded until you scan the code again.</p>
            <div className="actions left">
              <button className="btn danger" onClick={() => { void act('unlinkWhatsApp'); setConfirmUnlink(false); }}>Unlink</button>
              <button className="btn" onClick={() => setConfirmUnlink(false)}>Cancel</button>
            </div>
          </Notice>
        )}
      </section>

      <section className="panel">
        <h4>Setup and help</h4>
        <div className="actions left">
          <button className="btn" onClick={onRerunSetup}>Go through setup again</button>
          <button className="btn" onClick={() => void act('openLogs')}>Open log files</button>
        </div>
        <p className="muted small">
          Version {s.version}.{' '}
          {s.update.status === 'downloaded' ? <>Version {s.update.version} is ready. <button className="btn link" onClick={() => void act('restartToUpdate')}>Restart now to update</button></>
            : s.update.status === 'available' ? <>Downloading version {s.update.version}…</>
              : s.update.status === 'checking' ? 'Checking for updates…' : 'Updates install automatically.'}
        </p>
      </section>
    </div>
  );
}

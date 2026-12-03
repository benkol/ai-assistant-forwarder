import { useEffect, useState } from 'react';
import type { AppState, AssistantId } from '../shared/types';
import { act, timeAgo, useRunner } from './api';
import { AboutMe } from './screens/AboutMe';
import { AssistantPicker } from './screens/AssistantPicker';
import { ChatPicker } from './screens/ChatPicker';
import { Connect } from './screens/Connect';
import { LinkWhatsApp } from './screens/LinkWhatsApp';
import { SendAsMePanel } from './screens/SendAsMe';
import { SettingsPanel } from './screens/SettingsPanel';
import { AssistantLogo, Notice, StatusPill } from './ui';

type Tab = 'home' | 'chats' | 'assistant' | 'send' | 'settings';

function useNow(ms = 1000) {
  const [now, set] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => set(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

export function Dashboard({ s }: { s: AppState }) {
  const [tab, setTab] = useState<Tab>('home');
  const a = s.assistants.find((x) => x.id === s.settings.assistantId);
  const canReply = !!a?.canReply && a.status === 'available';
  const pending = s.requests.filter((r) => r.status === 'pending').length;
  const tabs: [Tab, string][] = [
    ['home', 'Overview'], ['chats', 'Chats'], ['assistant', 'Assistant'],
    ...(canReply ? [['send', `Send as me${pending ? ` (${pending})` : ''}`] as [Tab, string]] : []),
    ['settings', 'Settings'],
  ];
  useEffect(() => { if (tab === 'send' && !canReply) setTab('home'); }, [tab, canReply]);

  return (
    <div className="dash">
      <header className="topbar">
        <div className="brand"><img src="icon.png" width={28} height={28} alt="" /> AI Assistant Forwarder</div>
        <StatusPill link={s.health.link} paused={s.settings.paused} />
      </header>
      <nav className="tabs" role="tablist">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{label}</button>
        ))}
      </nav>
      <main className="dash-body">
        {tab === 'home' && <Overview s={s} goto={setTab} />}
        {tab === 'chats' && <><h2>Chats to forward</h2><ChatPicker s={s} /></>}
        {tab === 'assistant' && <AssistantTab s={s} />}
        {tab === 'send' && canReply && <SendAsMePanel s={s} />}
        {tab === 'settings' && <SettingsPanel s={s} onRerunSetup={() => void act('updateSettings', { setupComplete: false, setupStep: 'welcome' })} />}
      </main>
    </div>
  );
}

function Overview({ s, goto }: { s: AppState; goto(t: Tab): void }) {
  const now = useNow();
  const send = useRunner();
  const [result, setResult] = useState<string | null>(null);
  const a = s.assistants.find((x) => x.id === s.settings.assistantId);
  const selected = s.chats.filter((c) => c.selected).length;
  const mins = s.nextDigestAt ? Math.max(0, Math.ceil((s.nextDigestAt - now) / 60000)) : null;
  const pending = s.requests.filter((r) => r.status === 'pending');
  const link = s.health.link;

  return (
    <div className="stack">
      {(link === 'unlinked' || link === 'linking') && (
        <section className="panel attention">
          <h3>WhatsApp needs to be linked again</h3>
          <p>Nothing is being forwarded right now. Scan the code with your phone to fix it.</p>
          <LinkWhatsApp s={s} />
        </section>
      )}
      {link === 'reconnecting' && (
        <Notice kind="warn">Reconnecting to WhatsApp{s.health.downSince ? ` (since ${timeAgo(s.health.downSince)})` : ''}. Check that this computer is online. Messages are not lost; they'll be sent once it reconnects.</Notice>
      )}
      {pending.length > 0 && (
        <Notice kind="warn">
          Your assistant is waiting for you to approve {pending.length} message{pending.length > 1 ? 's' : ''}.{' '}
          <button className="btn link" onClick={() => goto('send')}>Review</button>
        </Notice>
      )}
      {s.update.status === 'downloaded' && (
        <Notice kind="info">A new version ({s.update.version}) is ready. <button className="btn link" onClick={() => void act('restartToUpdate')}>Restart to update</button></Notice>
      )}

      <div className="tiles">
        <div className="tile">
          <span className="tile-label">Sending to</span>
          <span className="tile-value row">{a && <AssistantLogo a={a} size={28} />} {a?.name ?? 'Not set'}</span>
          <span className="tile-sub">{s.settings.deliveryChannel === 'whatsapp' && a?.id === 'instinct' ? 'via WhatsApp' : s.settings.assistantFields.address}</span>
        </div>
        <div className="tile">
          <span className="tile-label">Chats forwarded</span>
          <span className="tile-value">{selected}</span>
          <button className="btn link" onClick={() => goto('chats')}>Change</button>
        </div>
        <div className="tile">
          <span className="tile-label">Waiting to send</span>
          <span className="tile-value">{s.queueCount} message{s.queueCount === 1 ? '' : 's'}</span>
          <span className="tile-sub">
            {s.settings.paused ? 'Paused' : s.queueCount === 0 ? 'Nothing new' : mins !== null ? `Next send in ${mins} min` : ''}
          </span>
        </div>
      </div>

      <div className="actions left">
        <button className="btn primary" disabled={send.busy || s.queueCount === 0} onClick={() => void send.run(async () => {
          const r = await act<{ sent?: number; error?: string }>('sendNow');
          if (r.error) throw new Error(r.error);
          setResult(r.sent ? `Sent ${r.sent} message${r.sent === 1 ? '' : 's'}.` : 'Nothing new to send.');
        })}>Send now</button>
        <button className="btn" onClick={() => void act('updateSettings', { paused: !s.settings.paused })}>{s.settings.paused ? 'Resume forwarding' : 'Pause forwarding'}</button>
      </div>
      {send.error && <Notice kind="error">{send.error}</Notice>}
      {result && !send.error && <Notice kind="ok">{result}</Notice>}

      <section className="panel">
        <h4>Recent activity</h4>
        {s.activity.length === 0 ? <p className="muted">Nothing yet.</p> : (
          <ul className="activity">
            {s.activity.slice(0, 30).map((e, i) => (
              <li key={`${e.at}-${i}`} className={e.kind}><span className="when">{timeAgo(e.at)}</span> {e.text}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function AssistantTab({ s }: { s: AppState }) {
  const [picking, setPicking] = useState(false);
  const [pick, setPick] = useState<AssistantId | null>(s.settings.assistantId);
  if (picking) {
    return (
      <div className="stack">
        <h2>Switch to a different assistant</h2>
        <AssistantPicker s={s} value={pick} onPick={setPick} />
        <div className="actions">
          <button className="btn" onClick={() => setPicking(false)}>Cancel</button>
          <button className="btn primary" disabled={!pick} onClick={() => {
            if (pick !== s.settings.assistantId) void act('updateSettings', { assistantId: pick, assistantFields: {}, deliveryChannel: 'email' });
            setPicking(false);
          }}>Use this assistant</button>
        </div>
      </div>
    );
  }
  return (
    <div className="stack">
      <div className="actions left"><button className="btn" onClick={() => setPicking(true)}>Switch assistant…</button></div>
      <Connect s={s} />
      <AboutMe s={s} />
    </div>
  );
}

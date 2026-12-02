import { useMemo, useState } from 'react';
import type { AppState, SendMode } from '../../shared/types';
import { act, timeAgo, useDraft } from '../api';
import { EmailSignIn, TeachPrompt } from './Connect';
import { Field, Notice, Switch } from '../ui';

const MODE_LABEL: Record<SendMode, string> = { off: 'Off', ask: 'Ask me', auto: 'Automatic' };
const STATUS: Record<string, string> = {
  pending: '⏳ Waiting for you', sent: '✅ Sent', refused: '🚫 Refused by the app', rejected: '❌ You said no', expired: '⌛ Expired', failed: '⚠️ Failed',
};

export function SendAsMePanel({ s }: { s: AppState }) {
  const a = s.assistants.find((x) => x.id === s.settings.assistantId);
  const on = s.settings.sendAsMe.enabled;
  const [limit, setLimit, draft] = useDraft(String(s.settings.sendAsMe.hourlyLimit));
  const [q, setQ] = useState('');
  const pending = s.requests.filter((r) => r.status === 'pending');
  const needsInbox = a?.id !== 'instinct' && !s.settings.email.extendedAccess;
  const chats = useMemo(() => s.chats.filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase())), [s.chats, q]);
  if (!a) return null;

  return (
    <div className="stack">
      <section className="panel">
        <div className="row spread">
          <div>
            <h3 className="inline">Let {a.name} send WhatsApp messages as you</h3>
            <p className="muted">Your assistant can ask the app to send a message from your WhatsApp. You decide which chats it may use, and whether you approve each one.</p>
          </div>
          <Switch on={on} onChange={(v) => void act('updateSettings', { sendAsMe: { ...s.settings.sendAsMe, enabled: v } })} label="Allow send as me" />
        </div>
        {on && needsInbox && (
          <Notice kind="warn">
            <p>{a.name} answers by email, so the app needs permission to read emails from {a.name} in your inbox. Sign in again to allow this.</p>
            {s.settings.email.provider === 'google' ? (
              <button className="btn" onClick={() => void act('signIn', 'google', true)}>Allow reading replies from {a.name}</button>
            ) : <EmailSignIn s={s} extended />}
          </Notice>
        )}
      </section>

      {pending.length > 0 && (
        <section className="panel attention">
          <h4>Waiting for your approval</h4>
          {pending.map((r) => (
            <div key={r.id} className="request">
              <div><strong>To {r.chatName}</strong> · {timeAgo(r.createdAt)}<blockquote>{r.text}</blockquote></div>
              <div className="actions left">
                <button className="btn primary" onClick={() => void act('decide', r.id, true)}>Send it</button>
                <button className="btn" onClick={() => void act('decide', r.id, false)}>Don't send</button>
              </div>
            </div>
          ))}
          <p className="muted small">You can also reply <strong>YES 1</strong> or <strong>NO 1</strong> (with the request number) in your WhatsApp "Message yourself" chat.</p>
        </section>
      )}

      {on && (
        <>
          <section className="panel">
            <h4>Which chats can {a.name} use?</h4>
            <p className="muted"><strong>Off</strong>: never. <strong>Ask me</strong>: you approve each message (safest). <strong>Automatic</strong>: sent right away. Messages from other people can try to trick an assistant, so use Automatic only for chats you fully trust.</p>
            <input className="search" type="search" placeholder="Search chats" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search chats" />
            <ul className="chat-list compact">
              {chats.map((c) => (
                <li key={c.id}>
                  <span className="chat-text"><span className="chat-name">{c.name}</span></span>
                  <div className="segmented" role="radiogroup" aria-label={`Send as me for ${c.name}`}>
                    {(['off', 'ask', 'auto'] as SendMode[]).map((m) => (
                      <button key={m} role="radio" aria-checked={c.sendMode === m} className={c.sendMode === m ? 'on' : ''} onClick={() => void act('setChat', c.id, { sendMode: m })}>{MODE_LABEL[m]}</button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
            <div className="row">
              <Field label="Most messages per hour">
                <input type="number" min={1} max={100} value={limit} onChange={(e) => setLimit(e.target.value)} />
              </Field>
              <button className="btn" disabled={!draft.dirty} onClick={() => { void act('updateSettings', { sendAsMe: { ...s.settings.sendAsMe, hourlyLimit: Number(limit) } }); draft.markSaved(); }}>Save</button>
            </div>
            <p className="muted small">Requests that arrive more than 30 minutes late are never sent. Requests you don't answer expire after 24 hours.</p>
          </section>

          <section className="panel">
            <h4>Update {a.name}'s instructions</h4>
            <p className="muted">Send this message to {a.name} again so it knows the request format.</p>
            <TeachPrompt s={s} />
          </section>
        </>
      )}

      <section className="panel">
        <h4>History</h4>
        {s.requests.length === 0 ? <p className="muted">No requests yet.</p> : (
          <table className="log">
            <thead><tr><th>When</th><th>To</th><th>Message</th><th>Result</th></tr></thead>
            <tbody>
              {s.requests.map((r) => (
                <tr key={r.id}>
                  <td>{new Date(r.createdAt).toLocaleString()}</td>
                  <td>{r.chatName}</td>
                  <td className="msg">{r.text}</td>
                  <td>{STATUS[r.status]}{r.reason ? <span className="muted small"><br />{r.reason}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

import { useEffect, useState } from 'react';
import type { AppState, EmailProvider, Settings } from '../../shared/types';
import { act, useDraft, useRunner } from '../api';
import { AssistantLogo, CopyBox, Field, Notice } from '../ui';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Sign in with Google / Microsoft. Shared by setup and settings. */
export function EmailSignIn({ s, extended = false }: { s: AppState; extended?: boolean }) {
  const r = useRunner();
  const signIn = (p: EmailProvider) => r.run(() => act('signIn', p, extended));
  if (s.settings.email.address) {
    return (
      <div className="signed-in">
        <span>✅ Signed in as <strong>{s.settings.email.address}</strong> ({s.settings.email.provider === 'google' ? 'Google' : 'Microsoft'})</span>
        <button className="btn link" onClick={() => void act('signOut')}>Use a different account</button>
      </div>
    );
  }
  return (
    <div className="stack">
      <div className="actions left">
        <button className="btn signin google" disabled={r.busy || !s.oauthConfigured.google} onClick={() => void signIn('google')}>
          <span className="g">G</span> Sign in with Google
        </button>
        <button className="btn signin microsoft" disabled={r.busy || !s.oauthConfigured.microsoft} onClick={() => void signIn('microsoft')}>
          <span className="ms"><i /><i /><i /><i /></span> Sign in with Microsoft{!s.oauthConfigured.microsoft && ' (coming soon)'}
        </button>
      </div>
      {!s.oauthConfigured.microsoft && (
        <p className="muted">Outlook and Hotmail aren't supported yet; an update will add them. For now, sign in with a Gmail account.
          You can create a free one at gmail.com just for this.</p>
      )}
      {r.busy && <p className="muted"><span className="spinner" /> Finish signing in in your browser, then come back here.</p>}
      {r.error && <Notice kind="error">{r.error}</Notice>}
      <details className="help-details">
        <summary>Google says "Google hasn't verified this app"?</summary>
        <p>That's expected: this app is shared among friends and family, so it hasn't been through Google's paid review.
          The app can only send email for you; it can't read your inbox unless you turn on "Assistant can reply" later.</p>
        <p><strong>1.</strong> Click <strong>Advanced</strong> (bottom left), not "Back to safety".</p>
        <img className="illustration" src="images/google-1-advanced.jpg" alt="Google warning screen with the Advanced link at the bottom left" />
        <p><strong>2.</strong> Click <strong>Go to AI Assistant Forwarder (unsafe)</strong>.</p>
        <img className="illustration" src="images/google-2-go-to.jpg" alt="Google warning screen showing the Go to AI Assistant Forwarder (unsafe) link" />
        <p><strong>3.</strong> Keep <strong>Send email on your behalf</strong> ticked and click <strong>Continue</strong>.</p>
        <img className="illustration" src="images/google-3-allow.jpg" alt="Google access screen with Send email on your behalf ticked" />
      </details>
    </div>
  );
}

export function TeachPrompt({ s }: { s: AppState }) {
  const [text, setText] = useState('');
  const [where, setWhere] = useState('');
  const key = JSON.stringify([s.settings.assistantId, s.settings.assistantFields, s.settings.email.address, s.settings.deliveryChannel, s.settings.sendAsMe.enabled]);
  useEffect(() => {
    void act<string>('teachPrompt').then(setText);
    void act<string>('teachWhere').then(setWhere);
  }, [key]);
  if (!text) return null;
  return (
    <div className="stack">
      <p>Your assistant needs to know what these emails are. <strong>{where}</strong> You only need to do this once.</p>
      <CopyBox text={text} label="Copy message" />
    </div>
  );
}

/** Choose the assistant's address, sign in to email, teach the assistant. */
export function Connect({ s, onDone }: { s: AppState; onDone?: () => void }) {
  const a = s.assistants.find((x) => x.id === s.settings.assistantId);
  const [fields, setFields, draft] = useDraft(s.settings.assistantFields);
  const [channel, setChannel] = useDraft<Settings['deliveryChannel']>(s.settings.deliveryChannel);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  if (!a) return <Notice kind="warn">Choose an assistant first.</Notice>;

  const field = a.fields[0];
  const value = (fields[field.key] ?? '').trim();
  const problem = !value
    ? null
    : !EMAIL_RE.test(value) ? `That doesn't look like an email address. It should look like ${field.placeholder}.`
      : field.domain && !value.toLowerCase().endsWith(`@${field.domain}`) ? `This address should end with @${field.domain}.` : null;
  const dirty = draft.dirty || channel !== s.settings.deliveryChannel;
  const canFinish = !!value && !problem && !!s.settings.email.address && !dirty;

  const save = () => {
    if (!value) { setErr(`Please type ${field.label.toLowerCase()}.`); return; }
    if (problem) { setErr(problem); return; }
    setErr(null);
    void act('updateSettings', { assistantFields: { ...fields, [field.key]: value }, deliveryChannel: channel });
    draft.markSaved();
    setSaved(true);
  };

  return (
    <div className="stack">
      <div className="row"><AssistantLogo a={a} size={36} /><h3 className="inline">Connect {a.name}</h3></div>

      <section className="panel">
        <h4>1. Where to send your messages</h4>
        <Field label={field.label} help={field.help}>
          <input
            type="email" value={fields[field.key] ?? ''} placeholder={field.placeholder} spellCheck={false}
            onChange={(e) => { setFields({ ...fields, [field.key]: e.target.value }); setSaved(false); }}
            aria-invalid={!!problem}
          />
        </Field>
        {problem && <p className="error-text">{problem}</p>}
        {a.offersWhatsAppDelivery && (
          <fieldset className="choices">
            <legend>How should messages reach {a.name}?</legend>
            <label><input type="radio" checked={channel === 'email'} onChange={() => setChannel('email')} /> By email <span className="tag">Recommended</span></label>
            <label>
              <input type="radio" checked={channel === 'whatsapp'} onChange={() => setChannel('whatsapp')} /> Into my WhatsApp chat with {a.name}
              <span className="help">This sends many messages from your own WhatsApp account, which WhatsApp may treat as spam and could block your number. Only use it if email doesn't work for you.</span>
            </label>
          </fieldset>
        )}
        <div className="actions left">
          <button className="btn" disabled={!dirty} onClick={save}>Save</button>
          {saved && !dirty && <span className="ok-text">✓ Saved</span>}
        </div>
        {err && <Notice kind="error">{err}</Notice>}
      </section>

      <section className="panel">
        <h4>2. Sign in to your email</h4>
        <p className="muted">The app sends your messages from your own email account. Use the address you'd like {a.name} to recognise.</p>
        <EmailSignIn s={s} />
        {a.setupHelp.map((h) => <Notice key={h} kind="info">{h}</Notice>)}
      </section>

      {value && !problem && s.settings.email.address && (
        <section className="panel">
          <h4>3. Tell {a.name} about the app</h4>
          <TeachPrompt s={s} />
        </section>
      )}

      {onDone && (
        <div className="actions">
          {!canFinish && <span className="muted small">{dirty ? 'Save your changes to continue.' : 'Fill in steps 1 and 2 to continue.'}</span>}
          <button className="btn primary" disabled={!canFinish} onClick={onDone}>Continue</button>
        </div>
      )}
    </div>
  );
}

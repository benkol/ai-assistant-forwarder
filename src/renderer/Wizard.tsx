import { useState } from 'react';
import type { AppState, SetupStep } from '../shared/types';
import { act, useRunner } from './api';
import { AboutMe } from './screens/AboutMe';
import { AssistantPicker } from './screens/AssistantPicker';
import { ChatPicker } from './screens/ChatPicker';
import { Connect } from './screens/Connect';
import { LinkWhatsApp } from './screens/LinkWhatsApp';
import { Notice } from './ui';

const STEPS: { id: SetupStep; title: string }[] = [
  { id: 'welcome', title: 'Welcome' },
  { id: 'whatsapp', title: 'Link WhatsApp' },
  { id: 'assistant', title: 'Your assistant' },
  { id: 'connect', title: 'Connect it' },
  { id: 'chats', title: 'Pick chats' },
  { id: 'test', title: 'Send a test' },
  { id: 'done', title: 'Done' },
];

export function Wizard({ s }: { s: AppState }) {
  const step = s.settings.setupStep;
  const idx = STEPS.findIndex((x) => x.id === step);
  const go = (id: SetupStep) => void act('updateSettings', { setupStep: id });
  const next = () => go(STEPS[Math.min(idx + 1, STEPS.length - 1)].id);
  const reached = (i: number) => i <= idx || (s.settings.setupComplete);

  return (
    <div className="wizard">
      <nav className="progress" aria-label="Setup steps">
        {STEPS.map((x, i) => (
          <button key={x.id} className={`pstep ${i === idx ? 'current' : ''} ${i < idx ? 'done' : ''}`} disabled={!reached(i)} onClick={() => go(x.id)} aria-current={i === idx ? 'step' : undefined}>
            <span className="num">{i < idx ? '✓' : i + 1}</span>
            <span className="ptitle">{x.title}</span>
          </button>
        ))}
      </nav>
      <main className="wizard-body">
        {step === 'welcome' && <Welcome onNext={next} />}
        {step === 'whatsapp' && (
          <>
            <h2>Link your WhatsApp</h2>
            <LinkWhatsApp s={s} onDone={next} />
          </>
        )}
        {step === 'assistant' && <ChooseAssistant s={s} onNext={next} />}
        {step === 'connect' && (
          <>
            <h2>Connect your assistant</h2>
            <Connect s={s} onDone={next} />
          </>
        )}
        {step === 'chats' && (
          <>
            <h2>Which chats should your assistant see?</h2>
            <p className="lead">Turn on the chats and groups you want forwarded. Everything else stays private. You can change this any time.</p>
            <ChatPicker s={s} />
            <AboutMe s={s} compact />
            <div className="actions">
              {!s.chats.some((c) => c.selected) && <span className="muted small">Turn on at least one chat.</span>}
              <button className="btn primary" disabled={!s.chats.some((c) => c.selected)} onClick={next}>Continue</button>
            </div>
          </>
        )}
        {step === 'test' && <TestStep s={s} onNext={next} />}
        {step === 'done' && <Done s={s} />}
      </main>
    </div>
  );
}

function Welcome({ onNext }: { onNext(): void }) {
  return (
    <div className="welcome">
      <img src="icon.png" width={96} height={96} alt="" />
      <h1>Welcome to AI Assistant Forwarder</h1>
      <p className="lead">This app sends messages from the WhatsApp chats you choose to your personal AI assistant, so it knows what's going on and can help you.</p>
      <ul className="bullets">
        <li><strong>You choose</strong> exactly which chats and groups are forwarded.</li>
        <li>Messages are collected and sent <strong>every few minutes</strong>, with who wrote them and where.</li>
        <li>It runs quietly in the background. Look for its icon next to the clock.</li>
      </ul>
      <p className="muted">Setup takes about 5 minutes. Have your phone with WhatsApp ready.</p>
      <div className="actions"><button className="btn primary big" onClick={onNext}>Let's start</button></div>
    </div>
  );
}

function ChooseAssistant({ s, onNext }: { s: AppState; onNext(): void }) {
  const [pick, setPick] = useState(s.settings.assistantId);
  return (
    <>
      <h2>Which assistant do you use?</h2>
      <p className="lead">Pick the one you already have an account with. You can switch later in Settings.</p>
      <AssistantPicker s={s} value={pick} onPick={setPick} />
      <div className="actions">
        <button className="btn primary" disabled={!pick} onClick={() => {
          if (pick !== s.settings.assistantId) void act('updateSettings', { assistantId: pick, assistantFields: {} });
          onNext();
        }}>Continue</button>
      </div>
    </>
  );
}

function TestStep({ s, onNext }: { s: AppState; onNext(): void }) {
  const r = useRunner();
  const [sent, setSent] = useState(false);
  const a = s.assistants.find((x) => x.id === s.settings.assistantId);
  return (
    <>
      <h2>Send a test</h2>
      <p className="lead">Let's check that {a?.name ?? 'your assistant'} receives messages. This sends one short test message.</p>
      <div className="actions left">
        <button className="btn primary" disabled={r.busy} onClick={() => void r.run(async () => {
          const res = await act<{ ok: boolean; error?: string }>('sendTest');
          if (!res.ok) throw new Error(res.error);
          setSent(true);
        })}>{r.busy ? 'Sending…' : sent ? 'Send another test' : 'Send test'}</button>
      </div>
      {r.error && <Notice kind="error">The test could not be sent: {r.error}</Notice>}
      {sent && (
        <Notice kind="ok">
          <p><strong>Test sent.</strong> In a minute or two, ask {a?.name}: <em>"Did you get a test from AI Assistant Forwarder?"</em></p>
        </Notice>
      )}
      <div className="actions">
        <button className="btn" onClick={onNext}>{sent ? 'It worked, continue' : 'Skip for now'}</button>
      </div>
    </>
  );
}

function Done({ s }: { s: AppState }) {
  const count = s.chats.filter((c) => c.selected).length;
  return (
    <div className="welcome">
      <div className="big-check" aria-hidden>✓</div>
      <h1>You're all set</h1>
      <p className="lead">{count} chat{count === 1 ? '' : 's'} will be forwarded every {s.settings.digestIntervalMin} minutes, whenever there's something new.</p>
      <ul className="bullets">
        <li>You can close this window. The app keeps running next to the clock. A <span className="dot-inline green" /> green icon means everything works.</li>
        <li>Open it again from the icon or the Start menu to change chats or settings.</li>
      </ul>
      <div className="actions"><button className="btn primary big" onClick={() => void act('updateSettings', { setupComplete: true })}>Open my dashboard</button></div>
    </div>
  );
}

import { useState } from 'react';
import type { AppState } from '../../shared/types';
import { act, useDraft } from '../api';

const MAX = 1500;

/** Free text about the user, sent above the line in every digest. */
export function AboutMe({ s, compact = false }: { s: AppState; compact?: boolean }) {
  const [text, setText, draft] = useDraft(s.settings.aboutMe ?? '');
  const [saved, setSaved] = useState(false);
  const dirty = text.trim() !== (s.settings.aboutMe ?? '');
  const save = () => {
    void act('updateSettings', { aboutMe: text });
    draft.markSaved();
    setSaved(true);
  };
  return (
    <section className="panel">
      <h4>About you{compact ? ' (optional)' : ''}</h4>
      <p className="muted">
        Tell your assistant who you are, so it understands your chats. For example: the names and ages of your kids, or who's who in your family.
        This goes to your assistant at the top of every digest.
      </p>
      <textarea
        className="about-me" dir="auto" rows={compact ? 3 : 5} maxLength={MAX} value={text}
        placeholder="e.g. I'm married to Sam. Our kids are Alex (9, in 4th grade) and Maya (6, in kindergarten)."
        onChange={(e) => { setText(e.target.value); setSaved(false); }}
        aria-label="About you"
      />
      <div className="actions left">
        <button className="btn" disabled={!dirty} onClick={save}>Save</button>
        {saved && !dirty && <span className="ok-text">✓ Saved</span>}
        <span className="muted small">{text.length}/{MAX}</span>
      </div>
    </section>
  );
}

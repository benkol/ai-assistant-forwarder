import type { AssistantId, AppState } from '../../shared/types';
import { AssistantLogo } from '../ui';

export function AssistantPicker({ s, value, onPick }: { s: AppState; value: AssistantId | null; onPick(id: AssistantId): void }) {
  return (
    <div className="cards" role="radiogroup" aria-label="Choose your assistant">
      {s.assistants.map((a) => {
        const soon = a.status === 'coming-soon';
        return (
          <button
            key={a.id} type="button" role="radio" aria-checked={value === a.id} disabled={soon}
            className={`card assistant ${value === a.id ? 'chosen' : ''} ${soon ? 'soon' : ''}`}
            onClick={() => onPick(a.id)}
          >
            <AssistantLogo a={a} />
            <span className="card-text">
              <span className="card-title">{a.name}{soon && <span className="badge">Coming soon</span>}</span>
              <span className="card-sub">{a.tagline}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

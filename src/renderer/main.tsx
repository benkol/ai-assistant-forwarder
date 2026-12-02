import { createRoot } from 'react-dom/client';
import { useAppState } from './api';
import { Dashboard } from './Dashboard';
import { Wizard } from './Wizard';

function App() {
  const s = useAppState();
  if (!s) return <div className="loading"><span className="spinner" /> Starting…</div>;
  return s.settings.setupComplete ? <Dashboard s={s} /> : <Wizard s={s} />;
}

createRoot(document.getElementById('root')!).render(<App />);

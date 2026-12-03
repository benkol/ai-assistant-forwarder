import { useMemo, useState } from 'react';
import type { AppState, ChatInfo } from '../../shared/types';
import { act, timeAgo, useRunner } from '../api';
import { Notice, Switch } from '../ui';

type Filter = 'all' | 'group' | 'direct' | 'selected';

/** The user's note on who a chat is. Sent to the assistant with every digest. */
function ChatNote({ c }: { c: ChatInfo }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(c.note ?? '');
  if (!editing) {
    return (
      <span className="chat-note">
        {c.note && <span className="note-text" dir="auto">📝 {c.note}</span>}
        <button className="btn link small" onClick={() => { setText(c.note ?? ''); setEditing(true); }}>
          {c.note ? 'Edit note' : 'Add a note for your assistant'}
        </button>
      </span>
    );
  }
  const save = () => { void act('setChat', c.id, { note: text }); setEditing(false); };
  return (
    <form className="chat-note editing" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <input
        type="text" dir="auto" autoFocus maxLength={300} value={text} onChange={(e) => setText(e.target.value)}
        placeholder={c.kind === 'group' ? "What is this group? e.g. My son's class: the teacher posts updates" : 'Who is this? e.g. My wife'}
        aria-label={`Note about ${c.name}`}
        onKeyDown={(e) => { if (e.key === 'Escape') setEditing(false); }}
      />
      <button className="btn small" type="submit">Save</button>
      <button className="btn link small" type="button" onClick={() => setEditing(false)}>Cancel</button>
    </form>
  );
}

export function ChatPicker({ s }: { s: AppState }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [phone, setPhone] = useState('');
  const add = useRunner();
  const [added, setAdded] = useState<string | null>(null);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return s.chats.filter((c) =>
      (filter === 'all' || (filter === 'selected' ? c.selected : c.kind === filter)) &&
      (!needle || c.name.toLowerCase().includes(needle) || (c.phone ?? '').replace(/\s/g, '').includes(needle.replace(/\s/g, ''))));
  }, [s.chats, q, filter]);
  const selectedCount = s.chats.filter((c) => c.selected).length;

  const toggle = (c: ChatInfo, on: boolean) => void act('setChat', c.id, { selected: on });

  return (
    <div className="stack">
      <div className="toolbar">
        <input className="search" type="search" placeholder="Search chats and groups" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search chats" />
        <div className="chips" role="tablist">
          {([['all', 'All'], ['group', 'Groups'], ['direct', 'Direct'], ['selected', `Selected (${selectedCount})`]] as [Filter, string][]).map(([k, label]) => (
            <button key={k} role="tab" aria-selected={filter === k} className={`chip ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>{label}</button>
          ))}
        </div>
      </div>

      {s.chats.length === 0 && (
        <Notice kind="info">
          {s.health.link === 'connected'
            ? <>Your chats are loading. Groups appear first; people appear once you or they send a message, or you can add them by phone number below.</>
            : <>Link WhatsApp first, then your chats appear here.</>}
        </Notice>
      )}

      <ul className="chat-list" aria-label="Chats">
        {list.map((c) => (
          <li key={c.id} className={c.selected ? 'on' : ''}>
            <span className={`avatar ${c.kind}`} aria-hidden>{c.kind === 'group' ? '👥' : c.name.replace(/^\+/, '').slice(0, 1).toUpperCase()}</span>
            <span className="chat-text">
              <span className="chat-name" dir="auto">{c.name}</span>
              <span className="chat-sub">{c.kind === 'group' ? 'Group' : c.phone ?? 'Person'}{c.lastMessageAt ? ` · last message ${timeAgo(c.lastMessageAt)}` : ''}</span>
              {c.selected && <ChatNote c={c} />}
            </span>
            <Switch on={c.selected} onChange={(v) => toggle(c, v)} label={`Forward ${c.name}`} />
          </li>
        ))}
        {s.chats.length > 0 && list.length === 0 && <li className="empty">No chats match.</li>}
      </ul>

      <form className="add-phone" onSubmit={(e) => {
        e.preventDefault();
        setAdded(null);
        void add.run(async () => {
          const r = await act<{ ok: boolean; error?: string }>('addByPhone', phone);
          if (!r.ok) throw new Error(r.error ?? 'Could not add that number');
          setAdded(phone);
          setPhone('');
        });
      }}>
        <label className="label" htmlFor="phone">Add a person by phone number</label>
        <div className="row">
          <input id="phone" type="tel" placeholder="+44 7700 900123" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <button className="btn" disabled={add.busy || phone.replace(/\D/g, '').length < 7 || s.health.link !== 'connected'}>Add</button>
        </div>
        <span className="help">Include the country code (for example +1 for the US, +44 for the UK).</span>
        {add.error && <Notice kind="error">{add.error}</Notice>}
        {added && <Notice kind="ok">Added {added} and turned it on.</Notice>}
      </form>
    </div>
  );
}

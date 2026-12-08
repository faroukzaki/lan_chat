import { useEffect, useState } from 'react';
import { Avatar } from './Avatar.jsx';
import { Close, Check, Lock } from './icons.jsx';
import { TRANSPORTS } from '../net/transports.js';

/** A panel that slides up from the bottom on phones, and sits in the middle on laptops. */
export function Sheet({ title, onClose, children, footer }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grip" aria-hidden="true" />
        <header className="sheet-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Close width={20} height={20} /></button>
        </header>
        <div className="sheet-body">{children}</div>
        {footer && <footer className="sheet-foot">{footer}</footer>}
      </div>
    </div>
  );
}

/** Everyone we know about: online first, then people who were here before. */
function people(state) {
  const online = new Set(state.online);
  const all = [...new Set([...state.online, ...state.known])].filter((n) => n !== state.me);
  return all.sort((a, b) => Number(online.has(b)) - Number(online.has(a)) || a.localeCompare(b)).map((n) => ({ name: n, online: online.has(n) }));
}

export function NewChatSheet({ state, onPick, onClose }) {
  const [typed, setTyped] = useState('');
  const list = people(state);
  const clean = typed.trim().toLowerCase().replace(/\s+/g, '-');

  return (
    <Sheet title="New chat" onClose={onClose}>
      <form className="type-name" onSubmit={(e) => { e.preventDefault(); if (clean && clean !== state.me && clean !== 'server') onPick(clean); }}>
        <input className="field" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type a name…" autoCapitalize="none" autoCorrect="off" spellCheck="false" />
        <button className="btn primary" disabled={!clean}>Open</button>
      </form>
      {list.length === 0 ? (
        <p className="empty-line">Nobody has joined yet.</p>
      ) : (
        <ul className="pick-list">
          {list.map((p) => (
            <li key={p.name}>
              <button className="pick" onClick={() => onPick(p.name)}>
                <Avatar name={p.name} size={40} online={p.online} />
                <span className="pick-name">{p.name}</span>
                <span className={`pick-state${p.online ? ' live' : ''}`}>{p.online ? 'online' : 'offline'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

export function NewGroupSheet({ state, onCreate, onClose }) {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState([]);
  const list = people(state);
  const toggle = (n) => setPicked((p) => (p.includes(n) ? p.filter((x) => x !== n) : [...p, n]));
  const ready = name.trim() && picked.length > 0;

  return (
    <Sheet
      title="New group"
      onClose={onClose}
      footer={
        <button className="btn primary wide" disabled={!ready} onClick={() => onCreate(name, picked)}>
          Create group{picked.length ? ` with ${picked.length + 1}` : ''}
        </button>
      }
    >
      <label className="label" htmlFor="gname">Group name</label>
      <input id="gname" className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Networks team" maxLength={40} autoFocus />

      <div className="label-row">
        <span className="label">Members</span>
        <span className="mono muted small">{picked.length} picked</span>
      </div>
      {picked.length > 0 && (
        <div className="chips">
          <span className="chip me">you</span>
          {picked.map((n) => (
            <button key={n} className="chip" onClick={() => toggle(n)}>{n} <Close width={12} height={12} /></button>
          ))}
        </div>
      )}
      {list.length === 0 ? (
        <p className="empty-line">Nobody to add yet. People show up here once they've joined.</p>
      ) : (
        <ul className="pick-list">
          {list.map((p) => {
            const on = picked.includes(p.name);
            return (
              <li key={p.name}>
                <button className={`pick${on ? ' on' : ''}`} onClick={() => toggle(p.name)} aria-pressed={on}>
                  <Avatar name={p.name} size={40} online={p.online} />
                  <span className="pick-name">{p.name}</span>
                  <span className="checkbox">{on && <Check width={14} height={14} />}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}

export function SettingsSheet({ client, state, protocol, onProtocol, onLogout, onClose }) {
  return (
    <Sheet title="Settings" onClose={onClose}>
      <div className="me-card">
        <Avatar name={state.me} size={56} />
        <div>
          <div className="me-name">{state.me}</div>
          <div className="mono muted small">{location.host}</div>
        </div>
      </div>

      <div className="setting">
        <div>
          <div className="setting-title">End-to-end encryption</div>
          <div className="muted small">Turn off only to compare plain vs locked messages for the report.</div>
        </div>
        <button className={`switch${state.encrypt ? ' on' : ''}`} role="switch" aria-checked={state.encrypt} onClick={() => client.setEncrypt(!state.encrypt)}>
          <span />
        </button>
      </div>

      <div className="setting column">
        <div className="setting-title">Protocol</div>
        <div className="segmented" role="radiogroup">
          {Object.entries(TRANSPORTS).map(([key, t]) => (
            <button key={key} role="radio" aria-checked={protocol === key} className={protocol === key ? 'on' : ''} onClick={() => onProtocol(key)}>{t.label}</button>
          ))}
          {!TRANSPORTS.sse && <button disabled title="Mohamed's part">HTTP + SSE</button>}
        </div>
      </div>

      <div className="setting column">
        <div className="setting-title">Your fingerprint</div>
        <div className="fingerprint mono">{client.fingerprint()}</div>
        <div className="muted small">Read it out to a friend. If it matches what their phone shows for you, nobody swapped your key.</div>
      </div>

      <button className="btn danger wide" onClick={onLogout}>Log out</button>
    </Sheet>
  );
}

export function ChatInfoSheet({ client, state, chatId, onOpenUser, onClose }) {
  const chat = state.chats[chatId];
  if (!chat) return null;
  const online = new Set(state.online);

  if (chat.kind === 'group') {
    const group = state.groups[chat.group];
    return (
      <Sheet title={group?.name ?? 'Group'} onClose={onClose}>
        <p className="muted small">Each message is locked separately for every member, so the laptop only ever sees scrambled copies.</p>
        <div className="label-row"><span className="label">{group?.members.length ?? 0} members</span></div>
        <ul className="pick-list">
          {(group?.members ?? []).map((n) => (
            <li key={n}>
              <button className="pick" disabled={n === state.me} onClick={() => onOpenUser(n)}>
                <Avatar name={n} size={40} online={online.has(n)} />
                <span className="pick-name">{n === state.me ? `${n} (you)` : n}</span>
                <span className="mono muted small">{n === state.me ? '' : (client.fingerprint(n) ?? 'no key yet')}</span>
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    );
  }

  const theirs = client.fingerprint(chat.peer);
  return (
    <Sheet title={chat.peer} onClose={onClose}>
      <div className="me-card">
        <Avatar name={chat.peer} size={56} online={online.has(chat.peer)} />
        <div>
          <div className="me-name">{chat.peer}</div>
          <div className={`small ${online.has(chat.peer) ? 'live' : 'muted'}`}>{online.has(chat.peer) ? 'online now' : 'offline'}</div>
        </div>
      </div>
      <div className="verify">
        <Lock width={18} height={18} />
        <p>Compare these on both phones. If they match, only you two can read this chat.</p>
      </div>
      <div className="fp-pair">
        <div>
          <div className="label">{chat.peer}</div>
          <div className="fingerprint mono">{theirs ?? 'No key yet'}</div>
        </div>
        <div>
          <div className="label">You</div>
          <div className="fingerprint mono">{client.fingerprint()}</div>
        </div>
      </div>
    </Sheet>
  );
}

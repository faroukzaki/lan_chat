import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Avatar, hueOf } from './Avatar.jsx';
import { Back, Send, Lock, Unlock, Ticks, Warn } from './icons.jsx';
import { clock } from './Home.jsx';

/** One conversation: a person or a group. */
export function ChatView({ client, state, chatId, onBack, onInfo }) {
  const chat = state.chats[chatId];
  const group = chat?.kind === 'group' ? state.groups[chat.group] : null;
  const [draft, setDraft] = useState('');
  const [openId, setOpenId] = useState(null);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const count = chat?.messages.length ?? 0;

  useEffect(() => {
    client.setActiveChat(chatId);
    return () => client.setActiveChat(null);
  }, [client, chatId]);

  // Mark as read again if a message lands while this chat is open
  useEffect(() => {
    if (chat?.unread) client.setActiveChat(chatId);
  }, [chat?.unread, client, chatId]);

  // Stick to the bottom when new messages arrive
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count, chatId]);

  // Grow the text box with what you type, up to 5 lines
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [draft]);

  if (!chat) return null;

  const online = new Set(state.online);
  const title = group ? group.name : chat.peer;
  const subtitle = group
    ? group.members.map((m) => (m === state.me ? 'you' : m)).join(', ')
    : online.has(chat.peer)
      ? 'online'
      : 'offline · messages will wait for them';

  function send(e) {
    e?.preventDefault();
    if (!draft.trim()) return;
    client.sendText(chatId, draft);
    setDraft('');
    inputRef.current?.focus();
  }

  function onKeyDown(e) {
    // Enter sends on a keyboard. Shift+Enter makes a new line.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia('(hover: hover)').matches) {
      send(e);
    }
  }

  return (
    <section className="chat">
      <header className="chat-head">
        <button className="icon-btn back" onClick={onBack} aria-label="Back"><Back /></button>
        <button className="chat-title" onClick={onInfo}>
          <Avatar name={title} size={38} online={!group && online.has(chat.peer)} group={Boolean(group)} />
          <span className="chat-title-text">
            <span className="chat-name">{title}</span>
            <span className={`chat-sub${!group && online.has(chat.peer) ? ' live' : ''}`}>{subtitle}</span>
          </span>
        </button>
        <button className={`icon-btn lock${state.encrypt ? ' on' : ''}`} onClick={onInfo} aria-label="Encryption details">
          {state.encrypt ? <Lock width={20} height={20} /> : <Unlock width={20} height={20} />}
        </button>
      </header>

      <div className="messages" ref={listRef}>
        <div className="e2e-note">
          {state.encrypt ? <Lock width={14} height={14} /> : <Unlock width={14} height={14} />}
          <span>{state.encrypt ? 'Locked end to end. The laptop only sees scrambled text.' : 'Encryption is off. The laptop can read these messages.'}</span>
        </div>
        {chat.messages.map((m, i) => {
          if (m.system) return <SystemLine key={m.id} m={m} />;
          const prev = chat.messages[i - 1];
          const next = chat.messages[i + 1];
          const startsRun = !prev || prev.system || prev.from !== m.from || m.time - prev.time > 120000;
          const endsRun = !next || next.system || next.from !== m.from || next.time - m.time > 120000;
          return (
            <Bubble
              key={m.id}
              m={m}
              showName={Boolean(group) && !m.mine && startsRun}
              tail={endsRun}
              first={startsRun}
              open={openId === m.id}
              onToggle={() => setOpenId(openId === m.id ? null : m.id)}
            />
          );
        })}
      </div>

      <form className="composer" onSubmit={send}>
        <textarea
          ref={inputRef}
          className="composer-input"
          rows={1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={group ? `Message ${group.name}` : `Message ${chat.peer}`}
          aria-label="Message"
        />
        <button className="send" disabled={!draft.trim()} aria-label="Send"><Send width={22} height={22} /></button>
      </form>
    </section>
  );
}

function Bubble({ m, showName, tail, first, open, onToggle }) {
  const cls = ['bubble', m.mine ? 'mine' : 'theirs', tail && 'tail', first && 'first', m.state && `is-${m.state}`].filter(Boolean).join(' ');
  return (
    <div className={`row ${m.mine ? 'out' : 'in'}`}>
      <button type="button" className={cls} onClick={onToggle} aria-expanded={open}>
        {showName && <span className="sender" style={{ '--h': hueOf(m.from) }}>{m.from}</span>}
        <Body m={m} />
        <span className="meta mono">
          {m.encrypted && <Lock width={11} height={11} className="meta-lock" />}
          {clock(m.time)}
          {m.mine && <Ticks status={m.status} />}
        </span>
      </button>
      {open && <Details m={m} />}
    </div>
  );
}

function Body({ m }) {
  if (m.state === 'locked') return <span className="text dim">Waiting for {m.from}'s key to unlock this…</span>;
  if (m.state === 'broken') return <span className="text dim"><Warn width={14} height={14} /> Couldn't decrypt this message. It may have been changed on the way.</span>;
  return <span className="text">{m.text}</span>;
}

const WORDS = { held: 'waiting for their key', waiting: 'not at the server yet', sent: 'at the server', delivered: 'on their phone' };

function Details({ m }) {
  return (
    <div className={`details ${m.mine ? 'out' : 'in'}`}>
      <div className="mono">id {m.id}</div>
      <div>{m.encrypted ? 'AES-256-GCM, locked on the sender’s phone' : 'Plain text'}</div>
      {m.mine && !m.copies && <div>Status: {WORDS[m.status]}</div>}
      {m.copies && (
        <ul className="copy-list">
          {Object.entries(m.copies).map(([who, s]) => (
            <li key={who}><Ticks status={s} /> {who} · {WORDS[s]}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SystemLine({ m }) {
  return (
    <div className={`system ${m.tone ?? ''}`}>
      {m.tone === 'warn' && <Warn width={14} height={14} />}
      <span>{m.text}</span>
    </div>
  );
}

import { Avatar } from './Avatar.jsx';
import { Ticks, Plus, Users, Chat } from './icons.jsx';
import { Signal } from './Login.jsx';
import { StatusPill } from './StatusPill.jsx';
import { userChat } from '../chat/ChatClient.js';

/** The list of people and groups. */
export function Home({ state, activeChat, onOpenUser, onOpenChat, onNewChat, onNewGroup, onSettings }) {
  const online = new Set(state.online);
  const chats = Object.values(state.chats)
    .filter((c) => c.kind === 'group' || c.messages.length > 0)
    .sort((a, b) => (b.last ?? 0) - (a.last ?? 0));

  // People who are online but we haven't talked to yet
  const fresh = state.online.filter((n) => !chats.some((c) => c.peer === n));

  return (
    <section className="home">
      <header className="home-head">
        <div className="brand">
          <span className="brand-mark"><Signal size={20} /></span>
          <span className="brand-name">LAN Chat</span>
        </div>
        <StatusPill status={state.status} />
        <button className="me-btn" onClick={onSettings} aria-label="Settings">
          <Avatar name={state.me} size={34} />
        </button>
      </header>

      <div className="home-scroll">
        <div className="online-block">
          <h2 className="section-label">
            On this Wi-Fi <span className="count mono">{state.online.length}</span>
          </h2>
          {state.online.length === 0 ? (
            <p className="empty-line">Nobody else yet. Ask a friend to open this page.</p>
          ) : (
            <ul className="online-row">
              {state.online.map((n) => (
                <li key={n}>
                  <button className="online-person" onClick={() => onOpenUser(n)}>
                    <Avatar name={n} size={52} online />
                    <span>{n}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <h2 className="section-label">Chats</h2>
        {chats.length === 0 && fresh.length === 0 ? (
          <div className="empty-chats">
            <Chat width={28} height={28} />
            <p>Your chats will show up here.</p>
          </div>
        ) : (
          <ul className="chat-list">
            {chats.map((c) => (
              <ChatRow
                key={c.id}
                chat={c}
                state={state}
                online={c.kind === 'user' && online.has(c.peer)}
                active={activeChat === c.id}
                onClick={() => onOpenChat(c.id)}
              />
            ))}
            {fresh.map((n) => (
              <li key={n}>
                <button className={`chat-row${activeChat === userChat(n) ? ' active' : ''}`} onClick={() => onOpenUser(n)}>
                  <Avatar name={n} online />
                  <span className="row-main">
                    <span className="row-top"><span className="row-name">{n}</span></span>
                    <span className="row-preview muted">Just joined · say hi</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <nav className="home-actions">
        <button className="btn ghost" onClick={onNewChat}><Plus width={18} height={18} /> New chat</button>
        <button className="btn primary" onClick={onNewGroup}><Users width={18} height={18} /> New group</button>
      </nav>
    </section>
  );
}

function ChatRow({ chat, state, online, active, onClick }) {
  const group = chat.kind === 'group' ? state.groups[chat.group] : null;
  const title = group ? group.name : chat.peer;
  const last = [...chat.messages].reverse().find((m) => !m.system) ?? chat.messages[chat.messages.length - 1];

  let preview = group ? `${group.members.length} members` : '';
  if (last) {
    const who = last.system ? '' : last.mine ? 'You: ' : group ? `${last.from}: ` : '';
    preview = who + previewText(last);
  }

  return (
    <li>
      <button className={`chat-row${active ? ' active' : ''}`} onClick={onClick}>
        <Avatar name={title} online={online} group={Boolean(group)} />
        <span className="row-main">
          <span className="row-top">
            <span className="row-name">{title}</span>
            {last && <span className="row-time mono">{clock(last.time)}</span>}
          </span>
          <span className="row-bottom">
            {last?.mine && <Ticks status={last.status} />}
            <span className={`row-preview${chat.unread ? ' strong' : ''}`}>{preview}</span>
            {chat.unread > 0 && <span className="badge mono">{chat.unread}</span>}
          </span>
        </span>
      </button>
    </li>
  );
}

export function previewText(m) {
  if (m.state === 'locked') return 'Waiting for their key…';
  if (m.state === 'broken') return "Couldn't decrypt this message";
  return m.text;
}

export function clock(t) {
  if (!t) return '';
  return new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

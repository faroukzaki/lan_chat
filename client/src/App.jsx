import { useCallback, useEffect, useState } from 'react';
import { useChat } from './chat/useChat.js';
import { savedProtocol, saveProtocol } from './net/transports.js';
import { Login } from './ui/Login.jsx';
import { Home } from './ui/Home.jsx';
import { ChatView } from './ui/ChatView.jsx';
import { NewChatSheet, NewGroupSheet, SettingsSheet, ChatInfoSheet } from './ui/Sheets.jsx';
import { Close, Warn } from './ui/icons.jsx';

const NAME_KEY = 'lanchat.me';

export function App() {
  const [me, setMe] = useState(() => safeGet(NAME_KEY));
  const [protocol, setProtocol] = useState(savedProtocol);
  const [client, state] = useChat(me, protocol);
  const [chatId, setChatId] = useState(null);
  const [sheet, setSheet] = useState(null); // 'newChat' | 'newGroup' | 'settings' | 'info'

  // The phone's back button closes the chat instead of leaving the page
  useEffect(() => {
    const onPop = () => { setSheet(null); setChatId(history.state?.chatId ?? null); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const open = useCallback((id) => {
    setSheet(null);
    if (id === chatId) return;
    if (chatId) history.replaceState({ chatId: id }, '');
    else history.pushState({ chatId: id }, '');
    setChatId(id);
  }, [chatId]);

  const back = useCallback(() => {
    if (history.state?.chatId) history.back();
    else setChatId(null);
  }, []);

  if (!me) {
    return <Login onJoin={(name) => { safeSet(NAME_KEY, name); setMe(name); }} />;
  }
  if (!client || !state) return null;

  const logout = () => {
    safeRemove(NAME_KEY);
    setSheet(null);
    setChatId(null);
    setMe(null);
  };

  return (
    <div className={`app${chatId ? ' in-chat' : ''}`}>
      <Home
        state={state}
        activeChat={chatId}
        onOpenChat={open}
        onOpenUser={(n) => open(client.openUser(n))}
        onNewChat={() => setSheet('newChat')}
        onNewGroup={() => setSheet('newGroup')}
        onSettings={() => setSheet('settings')}
      />

      <div className="pane">
        {chatId && state.chats[chatId] ? (
          <ChatView key={chatId} client={client} state={state} chatId={chatId} onBack={back} onInfo={() => setSheet('info')} />
        ) : (
          <div className="pane-empty">
            <p>Pick someone on the left to start talking.</p>
          </div>
        )}
      </div>

      {state.status !== 'online' && state.status !== 'replaced' && (
        <div className="offline-bar" role="status">
          {state.status === 'offline' ? 'No connection. Messages will send when you’re back.' : 'Connecting to the laptop…'}
        </div>
      )}

      {sheet === 'newChat' && <NewChatSheet state={state} onPick={(n) => open(client.openUser(n))} onClose={() => setSheet(null)} />}
      {sheet === 'newGroup' && <NewGroupSheet state={state} onCreate={(name, members) => open(client.createGroup(name, members))} onClose={() => setSheet(null)} />}
      {sheet === 'settings' && (
        <SettingsSheet
          client={client}
          state={state}
          protocol={protocol}
          onProtocol={(p) => { saveProtocol(p); setProtocol(p); }}
          onLogout={logout}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'info' && chatId && <ChatInfoSheet client={client} state={state} chatId={chatId} onOpenUser={(n) => open(client.openUser(n))} onClose={() => setSheet(null)} />}

      <div className="toasts" aria-live="polite">
        {state.toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`}>
            {t.tone === 'warn' && <Warn width={16} height={16} />}
            <span>{t.text}</span>
            <button className="icon-btn" onClick={() => client.dismissToast(t.id)} aria-label="Dismiss"><Close width={14} height={14} /></button>
          </div>
        ))}
      </div>

      {state.status === 'replaced' && (
        <div className="replaced">
          <div className="replaced-card">
            <h2>You're chatting somewhere else</h2>
            <p><b>{state.me}</b> joined from another phone or tab, so this one stepped aside.</p>
            <div className="replaced-actions">
              <button className="btn primary wide" onClick={() => client.reclaim()}>Use here instead</button>
              <button className="btn ghost wide" onClick={logout}>Log out</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function safeGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function safeSet(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } }
function safeRemove(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } }

/**
 * websocket.js: protocol 1, the phone's side of WebSocket (owner: Anas).
 *
 * It only moves JSON back and forth and keeps the connection alive.
 * It doesn't know about chats, acks or encryption; ChatClient does that.
 *
 * Every transport (this one, and Mohamed's HTTP + SSE one) has the same shape:
 *   const t = createWebSocketTransport({ onMessage, onOpen, onStatus });
 *   t.start('anas');   // connect and join
 *   t.send({...});     // true if it went out, false if we're offline
 *   t.stop();          // log out
 *
 * Status values: 'connecting' | 'online' | 'offline' | 'replaced'
 */

/** Close code from Zaki's server: the same name joined somewhere else. Don't reconnect. */
const REPLACED = 4001;

export function createWebSocketTransport({ onMessage, onOpen, onStatus, url = defaultUrl() }) {
  let name = '';
  let socket = null;
  let retryTimer = null;
  let retryDelay = 500;
  let stopped = true;

  function setStatus(status) {
    onStatus?.(status);
  }

  function connect() {
    clearTimeout(retryTimer);
    if (stopped) return;

    const mySocket = new WebSocket(url);
    socket = mySocket;
    setStatus('connecting');

    mySocket.onopen = () => {
      if (socket !== mySocket) return;
      retryDelay = 500;
      // Join first, every time we (re)connect. The server then sends keys, users and waiting messages.
      mySocket.send(JSON.stringify({ type: 'join', from: name }));
      setStatus('online');
      onOpen?.();
    };

    mySocket.onmessage = (event) => {
      if (socket !== mySocket) return;
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return; // not JSON, ignore it
      }
      onMessage?.(message);
    };

    mySocket.onclose = (event) => {
      if (socket !== mySocket) return; // an old socket we already replaced
      socket = null;
      if (event.code === REPLACED) {
        setStatus('replaced');
        return; // reconnecting here would kick the other tab out, forever
      }
      setStatus('offline');
      scheduleRetry();
    };

    // onerror is always followed by onclose, which does the retry
    mySocket.onerror = () => {};
  }

  function scheduleRetry() {
    if (stopped) return;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connect, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 4000); // 0.5s, 1s, 2s, 4s, 4s...
  }

  /** Drop the current socket without waiting for the browser to notice it's dead. */
  function dropAndReconnect() {
    const old = socket;
    socket = null;
    if (old) {
      old.onclose = null;
      try { old.close(); } catch { /* already closed */ }
    }
    retryDelay = 500;
    connect();
  }

  // Airplane mode: the browser tells us when the network goes and comes back.
  // We don't trust the old socket after that, so we open a fresh one (no page refresh needed).
  function handleOffline() {
    if (stopped) return;
    const old = socket;
    socket = null;
    if (old) {
      old.onclose = null;
      try { old.close(); } catch { /* fine */ }
    }
    clearTimeout(retryTimer);
    setStatus('offline');
  }
  function handleOnline() {
    if (!stopped) dropAndReconnect();
  }
  // Phones freeze pages in the background. When we come back, make sure we're still connected.
  function handleVisible() {
    if (stopped || document.visibilityState !== 'visible') return;
    if (!socket || socket.readyState > WebSocket.OPEN) dropAndReconnect();
  }

  return {
    name: 'websocket',

    start(myName) {
      name = myName;
      stopped = false;
      window.addEventListener('offline', handleOffline);
      window.addEventListener('online', handleOnline);
      document.addEventListener('visibilitychange', handleVisible);
      connect();
    },

    send(message) {
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(message));
        return true;
      }
      return false;
    },

    /** After 'replaced': the user chose to use this tab, so take the name back. */
    reclaim() {
      if (!stopped) dropAndReconnect();
    },

    stop() {
      stopped = true;
      clearTimeout(retryTimer);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisible);
      const old = socket;
      socket = null;
      if (old) {
        old.onclose = null;
        try { old.close(); } catch { /* fine */ }
      }
    },
  };
}

/** ws://<the address this page came from>/chat. Works with Vite's proxy and when Javalin serves the page. */
function defaultUrl() {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${location.host}/chat`;
}

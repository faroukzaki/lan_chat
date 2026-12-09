/**
 * sse.js: protocol 2, the phone's side of HTTP + SSE (owner: Mohamed).
 *
 * Same shape as websocket.js, so ChatClient doesn't know the difference:
 *   const t = createSseTransport({ onMessage, onOpen, onStatus });
 *   t.start('anas');   // open the stream (this is the join)
 *   t.send({...});     // true if it went out, false if we're offline
 *   t.stop();          // log out
 *
 * How it differs from WebSocket:
 *   - receiving: GET /events/{name}, a stream the server pushes into (EventSource)
 *   - sending:   POST /send/{name}, a normal request for each message
 *   - heartbeat: POST /ping/{name} every 2 s (EventSource can't answer pings by itself)
 *
 * Status values: 'connecting' | 'online' | 'offline' | 'replaced'
 */

const PING_EVERY_MS = 2000;

export function createSseTransport({ onMessage, onOpen, onStatus, baseUrl = '' }) {
  let name = '';
  let source = null;
  let retryTimer = null;
  let pingTimer = null;     // fallback heartbeat (plain setInterval)
  let pingWorker = null;    // main heartbeat (Web Worker timer)
  let pingWorkerUrl = null; // blob URL holding the Worker's code
  let retryDelay = 500;
  let stopped = true;

  function setStatus(status) {
    onStatus?.(status);
  }

  function url(path) {
    return `${baseUrl}/${path}/${encodeURIComponent(name)}`;
  }

  function connect() {
    clearTimeout(retryTimer);
    if (stopped) return;

    // Opening the stream IS the join: the server then sends keys, users and waiting messages.
    const mySource = new EventSource(url('events'));
    source = mySource;
    setStatus('connecting');

    mySource.onopen = () => {
      if (source !== mySource) return;
      retryDelay = 500;
      startPings();
      setStatus('online');
      onOpen?.();
    };

    // Every chat JSON arrives as an event named "msg"
    mySource.addEventListener('msg', (event) => {
      if (source !== mySource) return;
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return; // not JSON, ignore it
      }
      onMessage?.(message);
    });

    // The same name joined from somewhere else. Don't reconnect, or we'd kick them out forever.
    mySource.addEventListener('replaced', () => {
      if (source !== mySource) return;
      source = null;
      mySource.close();
      stopPings();
      setStatus('replaced');
    });

    // We handle reconnecting ourselves (like websocket.js), so we stop the browser's own retry.
    mySource.onerror = () => {
      if (source !== mySource) return;
      source = null;
      mySource.close();
      stopPings();
      setStatus('offline');
      scheduleRetry();
    };
  }

  function scheduleRetry() {
    if (stopped) return;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connect, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 4000); // 0.5s, 1s, 2s, 4s, 4s...
  }

  /** Send one "I'm still here" POST to the server. */
  function sendPing() {
    fetch(url('ping'), { method: 'POST' }).catch(() => {});
  }

  /**
   * "I'm still here". The server drops a phone that stays silent for about 8 seconds.
   * Chrome slows down setInterval in background tabs (to once a minute), which would get us
   * dropped. Timers inside a Web Worker are not slowed down like that, so the Worker ticks
   * every 2 s and tells us. If Workers fail, we fall back to a plain setInterval.
   */
  function startPings() {
    stopPings();
    try {
      const code = `setInterval(() => postMessage('tick'), ${PING_EVERY_MS});`;
      pingWorkerUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      pingWorker = new Worker(pingWorkerUrl);
      pingWorker.onmessage = sendPing;
      pingWorker.onerror = startFallbackPings; // e.g. blocked by the browser
    } catch {
      startFallbackPings();
    }
  }

  /** Plan B: the old plain timer on the page itself. */
  function startFallbackPings() {
    stopPings();
    pingTimer = setInterval(sendPing, PING_EVERY_MS);
  }

  /** Stop whichever heartbeat is running (Worker or setInterval). */
  function stopPings() {
    clearInterval(pingTimer);
    pingTimer = null;
    if (pingWorker) {
      pingWorker.terminate();
      pingWorker = null;
    }
    if (pingWorkerUrl) {
      URL.revokeObjectURL(pingWorkerUrl);
      pingWorkerUrl = null;
    }
  }

  function closeSource() {
    const old = source;
    source = null;
    stopPings();
    if (old) {
      old.onerror = null;
      try { old.close(); } catch { /* already closed */ }
    }
  }

  function dropAndReconnect() {
    closeSource();
    retryDelay = 500;
    connect();
  }

  // Airplane mode: the browser tells us when the network goes and comes back.
  function handleOffline() {
    if (stopped) return;
    closeSource();
    clearTimeout(retryTimer);
    setStatus('offline');
  }
  function handleOnline() {
    if (!stopped) dropAndReconnect();
  }
  // Phones freeze pages in the background. When we come back, make sure we're still connected.
  function handleVisible() {
    if (stopped || document.visibilityState !== 'visible') return;
    if (!source || source.readyState === EventSource.CLOSED) dropAndReconnect();
  }

  return {
    name: 'sse',

    start(myName) {
      name = myName;
      stopped = false;
      window.addEventListener('offline', handleOffline);
      window.addEventListener('online', handleOnline);
      document.addEventListener('visibilitychange', handleVisible);
      connect();
    },

    send(message) {
      if (!source || source.readyState !== EventSource.OPEN) return false;
      fetch(url('send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(message),
      }).catch(() => {}); // if it failed, there's no ack, so ChatClient sends it again
      return true;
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
      closeSource();
    },
  };
}
/**
 * transports.js: the list of protocols the chat can use.
 *
 * The chat screens and ChatClient only talk to "a transport", so a new protocol
 * plugs in here without touching them.
 *
 * Mohamed: add your HTTP + SSE transport to this list, e.g.
 *   import { createSseTransport } from './sse.js';
 *   sse: { label: 'HTTP + SSE', create: createSseTransport },
 * It needs the same shape as createWebSocketTransport (see websocket.js):
 * start(name), send(message) -> boolean, stop(), and it calls
 * onOpen / onMessage / onStatus. The Settings sheet then shows it automatically.
 */

import { createWebSocketTransport } from './websocket.js';
import { createSseTransport } from './sse.js';

export const TRANSPORTS = {
  websocket: { label: 'WebSocket', create: createWebSocketTransport },
  sse: { label: 'HTTP + SSE', create: createSseTransport },
};


const SETTING = 'lanchat.protocol';

export function savedProtocol() {
  const saved = safeGet(SETTING);
  return saved && TRANSPORTS[saved] ? saved : 'websocket';
}

export function saveProtocol(key) {
  try { localStorage.setItem(SETTING, key); } catch { /* private mode */ }
}

function safeGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

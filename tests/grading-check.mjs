/**
 * grading-check.mjs: checks the server against the CSEN 503 grading sheet, using fake phones.
 *
 * The server must already be running (Main.java). Then, from the lan_chat folder:
 *     node tests/grading-check.mjs
 * It prints PASS / FAIL for each check and saves the same text to tests/results.txt.
 * Takes about a minute. Needs Node 22+ (built-in WebSocket and fetch).
 * If `npm run dev` is also running, it checks the page's address (5173) too.
 *
 * The fake phones use names starting with "chk", so they don't mix with real chats.
 */
import net from 'node:net';
import crypto from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const HOST = process.argv[2] || 'localhost:8080';
const VITE = 'localhost:5173';
const TAG = 'chk' + Date.now().toString(36).slice(-5);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const lines = [];
const results = [];
function log(text) { console.log(text); lines.push(text); }
function check(name, ok, detail = '') {
  results.push(ok);
  log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '   (' + detail + ')' : ''}`);
}
function section(title) { log(`\n== ${title} ==`); }

// ---------------------------------------------------------------------------
// Fake phones
// ---------------------------------------------------------------------------

/**
 * A phone that behaves like the chat page: joins, acks every message it gets,
 * and keeps a list of everything it received.
 */
class Phone {
  constructor(name, protocol = 'ws', host = HOST) {
    this.name = name;
    this.protocol = protocol;
    this.host = host;
    this.inbox = [];      // every JSON received
    this.autoAck = true;
  }

  get messages() { return this.inbox.filter((m) => m.type === 'message'); }
  acks(id) { return this.inbox.filter((m) => m.type === 'ack' && m.id === id); }

  handle(m) {
    m._at = performance.now();
    this.inbox.push(m);
    if (m.type === 'message' && this.autoAck) {
      this.send({ type: 'ack', id: m.id, from: this.name, to: m.from });
    }
  }

  async connect() {
    if (this.protocol === 'ws') {
      const socket = new WebSocket(`ws://${this.host}/chat`);
      await new Promise((ok, fail) => {
        socket.onopen = ok;
        socket.onerror = () => fail(new Error(`WebSocket to ${this.host} failed`));
      });
      socket.onmessage = (e) => { try { this.handle(JSON.parse(e.data)); } catch { /* not JSON */ } };
      this.socket = socket;
      this.rawSend = (text) => socket.readyState === 1 && socket.send(text);
      this.rawSend(JSON.stringify({ type: 'join', from: this.name }));
    } else {
      const base = `http://${this.host}`;
      this.abort = new AbortController();
      const res = await fetch(`${base}/events/${encodeURIComponent(this.name)}`, {
        signal: this.abort.signal, headers: { Accept: 'text/event-stream' },
      });
      if (!res.ok) throw new Error(`SSE to ${this.host} failed: ${res.status}`);
      readSse(res.body, (m) => this.handle(m)).catch(() => {});
      const post = (path, body) => fetch(`${base}/${path}/${encodeURIComponent(this.name)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
      }).catch(() => {});
      this.rawSend = (text) => post('send', text);
      this.pinger = setInterval(() => post('ping'), 2000);
    }
    await sleep(300);
    return this;
  }

  send(obj) { this.rawSend?.(JSON.stringify(obj)); }

  /** Close normally, like closing the browser tab. */
  close() {
    if (this.socket) this.socket.close();
    if (this.abort) { clearInterval(this.pinger); this.abort.abort(); }
    this.rawSend = null;
  }
}

/** Reads an SSE stream and calls onMessage for every "msg" event. */
async function readSse(body, onMessage) {
  const decoder = new TextDecoder();
  let buffer = '', event = 'message', data = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).replace(/\r$/, '');
      buffer = buffer.slice(nl + 1);
      if (line === '') {
        if (event === 'msg' && data) { try { onMessage(JSON.parse(data)); } catch { /* skip */ } }
        event = 'message'; data = '';
      } else if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data += (data ? '\n' : '') + line.slice(5).replace(/^ /, '');
    }
  }
}

/**
 * A phone that joins over WebSocket and then goes completely silent, like a phone
 * whose Wi-Fi was switched off: no close, no pong, nothing. Built on a plain TCP
 * socket because the browser-style WebSocket always answers pings.
 */
async function silentPhone(name) {
  const [h, p] = HOST.split(':');
  const sock = net.connect(Number(p || 80), h);
  await new Promise((ok, fail) => { sock.once('connect', ok); sock.once('error', fail); });
  const key = crypto.randomBytes(16).toString('base64');
  sock.write(`GET /chat HTTP/1.1\r\nHost: ${HOST}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n`
    + `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
  await new Promise((ok) => sock.once('data', ok)); // "101 Switching Protocols"
  const payload = Buffer.from(JSON.stringify({ type: 'join', from: name }));
  const mask = crypto.randomBytes(4);
  const header = payload.length < 126
    ? Buffer.from([0x81, 0x80 | payload.length])
    : Buffer.from([0x81, 0x80 | 126, payload.length >> 8, payload.length & 255]);
  const masked = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]));
  sock.write(Buffer.concat([header, mask, masked]));
  sock.on('data', () => {});   // read and ignore everything (never pong)
  sock.on('error', () => {});
  return sock;
}

async function stats(host = HOST) {
  const res = await fetch(`http://${host}/stats`, { cache: 'no-store' });
  return res.json();
}

/** Wait until test() is true, or the time runs out. Returns how long it took (ms) or -1. */
async function waitFor(test, timeoutMs) {
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    try { if (await test()) return Math.round(performance.now() - start); } catch { /* retry */ }
    await sleep(100);
  }
  return -1;
}

let counter = 0;
function message(from, to, text, extra = {}) {
  return { type: 'message', id: `${from}-${Date.now()}${String(++counter).padStart(4, '0')}`, from, to, text, ...extra };
}
const textsFrom = (phone, from) => phone.messages.filter((m) => m.from === from).map((m) => m.text);

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

async function main() {
  log(`LAN Chat grading check, ${new Date().toLocaleString()}, server ${HOST}, phones named ${TAG}-*`);
  try { await stats(); } catch {
    log(`Can't reach http://${HOST}/stats. Is the server (Main.java) running?`);
    writeFileSync(new URL('./results.txt', import.meta.url), lines.join('\n') + '\n');
    process.exit(1);
  }

  // ---- connecting ----
  section('All clients connect + simultaneous connections');
  const before = (await stats()).online;
  const A = await new Phone(`${TAG}-a`).connect();
  const B = await new Phone(`${TAG}-b`).connect();
  const C = await new Phone(`${TAG}-c`).connect();
  let s = await stats();
  check('3 phones show as connected at the same time on /stats', s.online - before === 3
    && [A, B, C].every((p) => s.names.includes(p.name)), `online ${before} -> ${s.online}`);
  const usersMsg = C.inbox.filter((m) => m.type === 'users').at(-1);
  check('every phone gets the "users" list', usersMsg && [A, B, C].every((p) => usersMsg.users.includes(p.name)));

  // ---- bi-directional + distinct ----
  section('Bi-directional exchange, distinct chats');
  const ring = [[A, B], [B, C], [C, A]];
  for (const [from, to] of ring) from.send(message(from.name, to.name, `ring from ${from.name}`));
  await sleep(1000);
  check('message around the circle A→B→C→A, each arrives within 1 s',
    ring.every(([from, to]) => textsFrom(to, from.name).includes(`ring from ${from.name}`)));
  const t0 = performance.now();
  A.send(message(A.name, B.name, 'convo 1'));
  await waitFor(() => textsFrom(B, A.name).includes('convo 1'), 2000);
  B.send(message(B.name, A.name, 'convo 2'));
  await waitFor(() => textsFrom(A, B.name).includes('convo 2'), 2000);
  A.send(message(A.name, B.name, 'convo 3'));
  await waitFor(() => textsFrom(B, A.name).includes('convo 3'), 2000);
  const convoMs = Math.round(performance.now() - t0);
  check('back-and-forth A↔B works both ways', textsFrom(B, A.name).includes('convo 3')
    && textsFrom(A, B.name).includes('convo 2'), `3 messages in ${convoMs} ms`);
  check('C never receives the A↔B conversation',
    !C.messages.some((m) => m.text.startsWith('convo')));

  // ---- encapsulation ----
  section('Correct message encapsulation');
  const special = 'مرحبا يا شباب "quotes" \'single\' {"json":[1,2]} | pipe \\ backslash \\n \\t literal\nsecond line\n\tthird with real tab';
  A.send(message(A.name, B.name, special));
  await waitFor(() => textsFrom(B, A.name).includes(special), 2000);
  check('special characters (Arabic, quotes, braces, |, \\, typed \\n \\t, new lines) arrive exactly',
    textsFrom(B, A.name).includes(special));
  for (let i = 1; i <= 20; i++) A.send(message(A.name, B.name, `burst ${i}`));
  await waitFor(() => textsFrom(B, A.name).filter((t) => t.startsWith('burst')).length >= 20, 3000);
  const burst = textsFrom(B, A.name).filter((t) => t.startsWith('burst '));
  check('20 messages sent quickly arrive separately and in order (none merged or split)',
    burst.join(',') === Array.from({ length: 20 }, (_, i) => `burst ${i + 1}`).join(','), `${burst.length} received`);

  // ---- simultaneous ----
  section('Two phones send at the exact same moment');
  A.send(message(A.name, B.name, 'same moment from A'));
  C.send(message(C.name, B.name, 'same moment from C'));
  await sleep(1000);
  check('both messages arrive complete',
    textsFrom(B, A.name).includes('same moment from A') && textsFrom(B, C.name).includes('same moment from C'));

  // ---- duplication ----
  section('No message duplication');
  const repeat = message(A.name, B.name, 'sent twice with the same id');
  A.send(repeat); await sleep(200); A.send(repeat);
  await sleep(800);
  check('a repeated id is delivered only once', textsFrom(B, A.name).filter((t) => t === repeat.text).length === 1);
  check('the sender gets a server ack for each try (so it stops resending)',
    A.acks(repeat.id).filter((m) => m.from === 'server').length === 2);
  check('the sender gets the "delivered" ack from the receiver', A.acks(repeat.id).some((m) => m.from === B.name));

  // ---- receiver doesn't ack -> server resends ----
  B.autoAck = false;
  const unacked = message(A.name, B.name, 'not acked at first');
  A.send(unacked);
  await sleep(4500);
  const copies = B.messages.filter((m) => m.id === unacked.id).length;
  check('server resends a message the phone did not ack (after ~3 s)', copies >= 2, `${copies} copies in 4.5 s`);
  B.autoAck = true;
  B.send({ type: 'ack', id: unacked.id, from: B.name, to: A.name });
  await sleep(4000);
  check('once acked, the server stops resending', B.messages.filter((m) => m.id === unacked.id).length === copies);

  // ---- airplane mode ----
  section('Phone goes offline (Wi-Fi off) + instant sync on reconnect');
  const dName = `${TAG}-d`;
  const D = await new Phone(dName).connect();
  D.close(); await sleep(300);
  const quiet = await silentPhone(dName);  // D's phone, now silent
  await sleep(300);
  for (let i = 1; i <= 5; i++) A.send(message(A.name, dName, `offline ${i}`));
  // While D is silent the server still thinks it's online: the others must not slow down
  const lat = [];
  for (let i = 0; i < 5; i++) {
    const m = message(A.name, C.name, `while D silent ${i}`);
    const t = performance.now();
    A.send(m);
    await waitFor(() => textsFrom(C, A.name).includes(m.text), 2000);
    lat.push(Math.round(performance.now() - t));
  }
  check('a silent phone does not delay anyone else (A→C within 1 s)', lat.every((x) => x < 1000), `${lat.join(', ')} ms`);
  const gone = await waitFor(async () => !(await stats()).names.includes(dName), 15000);
  check('silent phone leaves the online count within ~10 s', gone >= 0 && gone <= 11000,
    gone < 0 ? 'still listed after 15 s' : `removed after ${(gone / 1000).toFixed(1)} s more`);
  quiet.destroy();
  const D2 = await new Phone(dName).connect();
  await waitFor(() => D2.messages.filter((m) => m.text.startsWith('offline')).length >= 5, 4000);
  const off = D2.messages.filter((m) => m.from === A.name && m.text.startsWith('offline')).map((m) => m.text);
  check('after reconnect all 5 missed messages arrive by themselves', off.length >= 5, `${off.length} received`);
  check('no gaps and no repeats, in order', off.join(',') === 'offline 1,offline 2,offline 3,offline 4,offline 5', off.join(','));
  await sleep(500);
  check('the sender gets the "delivered" acks after reconnect',
    off.length > 0 && D2.messages.filter((m) => m.text.startsWith('offline')).every((m) => A.acks(m.id).some((k) => k.from === dName)));

  // ---- closed socket ----
  section('Server handles a closed socket');
  const cBefore = (await stats()).online;
  C.close();
  const dropped = await waitFor(async () => (await stats()).online === cBefore - 1, 10000);
  check('closing a tab lowers the online count within 10 s', dropped >= 0, dropped >= 0 ? `${dropped} ms` : 'did not drop');
  A.send(message(A.name, B.name, 'still working after C left'));
  await sleep(800);
  check('the others keep chatting normally', textsFrom(B, A.name).includes('still working after C left'));
  B.send(message(B.name, C.name, 'C is offline now'));
  await sleep(500);
  check('the server is still running', (await stats()).online >= 2);

  // ---- metrics ----
  section('Server real-time metrics');
  for (let i = 0; i < 15; i++) A.send(message(A.name, B.name, `rate ${i}`));
  await sleep(1300);
  s = await stats();
  check('/stats shows at least 2 metrics that react (online, messages per second)',
    typeof s.online === 'number' && s.messagesPerSecond > 0, `online ${s.online}, ${s.messagesPerSecond} msg/s, ${s.bytesPerSecond} B/s`);

  // ---- protocol 2: SSE ----
  section('Protocol 2: HTTP + SSE');
  const X = await new Phone(`${TAG}-x`, 'sse').connect();
  check('an SSE phone shows on /stats', (await stats()).names.includes(X.name));
  A.send(message(A.name, X.name, 'websocket to sse'));
  X.send(message(X.name, A.name, special));
  await sleep(1000);
  check('WebSocket → SSE works', textsFrom(X, A.name).includes('websocket to sse'));
  check('SSE → WebSocket works, special characters exact', textsFrom(A, X.name).includes(special));
  for (let i = 1; i <= 10; i++) X.send(message(X.name, A.name, `sse burst ${i}`));
  await waitFor(() => textsFrom(A, X.name).filter((t) => t.startsWith('sse burst')).length >= 10, 3000);
  const sseBurst = textsFrom(A, X.name).filter((t) => t.startsWith('sse burst'));
  check('10 quick SSE sends all arrive once', new Set(sseBurst).size === 10 && sseBurst.length === 10,
    `${sseBurst.length} received${sseBurst.join(',') === Array.from({ length: 10 }, (_, i) => `sse burst ${i + 1}`).join(',') ? ', in order' : ', order: ' + sseBurst.map((t) => t.split(' ')[2]).join(' ')}`);
  X.close();
  await waitFor(async () => !(await stats()).names.includes(X.name), 10000);
  for (let i = 1; i <= 3; i++) A.send(message(A.name, X.name, `sse offline ${i}`));
  await sleep(500);
  const X2 = await new Phone(X.name, 'sse').connect();
  await waitFor(() => X2.messages.filter((m) => m.text.startsWith('sse offline')).length >= 3, 4000);
  const sseOff = X2.messages.filter((m) => m.text.startsWith('sse offline')).map((m) => m.text);
  check('SSE phone gets missed messages after reconnect, once, in order',
    sseOff.join(',') === 'sse offline 1,sse offline 2,sse offline 3', sseOff.join(',') || 'none');

  // ---- groups ----
  section('Additional feature: group chat');
  const gid = `${A.name}-g${Date.now()}`;
  const offlineMember = `${TAG}-e`;   // never connected yet = offline
  A.send({ type: 'group_create', from: A.name, group: gid, name: 'Team test', members: [A.name, B.name, offlineMember] });
  await sleep(600);
  const bGroups = B.inbox.filter((m) => m.type === 'groups').at(-1);
  check('online members get the new group', bGroups?.groups.some((g) => g.group === gid && g.members.length === 3));
  for (const to of [B.name, offlineMember]) {
    A.send(message(A.name, to, 'group hello', { group: gid, id: `${A.name}-gm1-${to}` }));
  }
  await sleep(600);
  const E = await new Phone(offlineMember).connect();
  await sleep(600);
  check('a member who was offline learns the group when joining',
    E.inbox.some((m) => m.type === 'groups' && m.groups.some((g) => g.group === gid)));
  check('offline member gets the group message exactly once',
    E.messages.filter((m) => m.group === gid).length === 1);
  check('online member got it once, with the group field', B.messages.filter((m) => m.group === gid).length === 1);

  // ---- encryption ----
  section('Additional feature: end-to-end encryption');
  try {
    const { E2ESession, memoryStorage } = await import('../client/src/crypto/e2e.js');
    const sa = new E2ESession(A.name, memoryStorage());
    const sb = new E2ESession(B.name, memoryStorage());
    A.send(sa.keyMessage());
    B.send(sb.keyMessage());
    await sleep(600);
    const keyAtB = B.inbox.find((m) => m.type === 'key' && m.from === A.name);
    const keyAtA = A.inbox.find((m) => m.type === 'key' && m.from === B.name);
    check('public keys are passed between phones by the server', Boolean(keyAtA && keyAtB));
    sa.handleKeyMessage(keyAtA); sb.handleKeyMessage(keyAtB);
    const plain = message(A.name, B.name, 'top secret 123');
    const wire = sa.encryptMessage(plain);
    A.send(wire);
    await sleep(600);
    const arrived = B.messages.find((m) => m.id === plain.id);
    check('encrypted message arrives and the receiver can read it',
      arrived && sb.decryptMessage(arrived).text === 'top secret 123');
    check('what passes through the server is scrambled', arrived && arrived.text !== 'top secret 123' && Boolean(arrived.iv),
      `look at the server terminal now: the RECV line for id ${plain.id} must show scrambled "text"`);
    const newcomer = await new Phone(`${TAG}-f`).connect();
    check('a phone that joins later gets the saved keys',
      newcomer.inbox.some((m) => m.type === 'key' && m.from === A.name));
    newcomer.close();
  } catch (e) {
    check('encryption check could run', false, `${e.message} (run "npm install" in client first)`);
  }

  // ---- through Vite (the address phones actually open) ----
  section('Through the chat page address (npm run dev, port 5173)');
  let viteUp = false;
  try { viteUp = (await fetch(`http://${VITE}/`)).ok; } catch { /* not running */ }
  if (!viteUp) {
    log('SKIP  npm run dev is not running, so the 5173 checks were skipped');
  } else {
    try {
      const VW = await new Phone(`${TAG}-vw`, 'ws', VITE).connect();
      const VS = await new Phone(`${TAG}-vs`, 'sse', VITE).connect();
      VW.send(message(VW.name, VS.name, 'ws via vite'));
      VS.send(message(VS.name, VW.name, 'sse via vite'));
      await sleep(1000);
      check('WebSocket through port 5173 works', textsFrom(VS, VW.name).includes('ws via vite'));
      check('SSE through port 5173 works (receive and send)', textsFrom(VW, VS.name).includes('sse via vite'));
      VS.close();
      await sleep(300);
      VW.send(message(VW.name, VS.name, 'sse via vite while away'));
      await sleep(300);
      const VS2 = await new Phone(VS.name, 'sse', VITE).connect();
      await sleep(800);
      check('SSE reconnect through 5173 gets the missed message', textsFrom(VS2, VW.name).includes('sse via vite while away'));
      VW.close(); VS2.close();
    } catch (e) {
      check('connecting through 5173', false, e.message);
    }
  }

  [A, B, D2, X2, E].forEach((p) => p.close());
  const failed = results.filter((ok) => !ok).length;
  log(`\n${results.length - failed}/${results.length} checks passed${failed ? `, ${failed} FAILED` : ''}`);
  writeFileSync(new URL('./results.txt', import.meta.url), lines.join('\n') + '\n');
  log('Saved to tests/results.txt');
  await sleep(300);
  process.exit(0);
}

main().catch((e) => {
  log(`Stopped with an error: ${e.stack}`);
  writeFileSync(new URL('./results.txt', import.meta.url), lines.join('\n') + '\n');
  process.exit(1);
});

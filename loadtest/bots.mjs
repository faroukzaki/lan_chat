/**
 * bots.mjs: load test with fake users (owner: Part 3, HTTP+SSE).
 *
 * For each protocol (WebSocket, SSE) and each N (10, 50, 100):
 *   - N bots join the chat server.
 *   - Every bot sends MSGS_PER_BOT messages to the next bot (bot i -> bot i+1).
 *   - Latency = time from "send" until the other bot receives it. All bots run in this
 *     one Node process, so they share one clock and one-way times are fair.
 *   - The receiver acks every message (like the real chat page), so the server
 *     doesn't keep resending it.
 * Prints a table and saves loadtest/results.csv.
 *
 * Run:  node loadtest/bots.mjs            (server must be on localhost:8080)
 *       node loadtest/bots.mjs 192.168.1.5:8080
 * Needs Node 22+ (built-in WebSocket and fetch).
 */
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const HOST = process.argv[2] || 'localhost:8080';
const SIZES = [10, 50, 100];
const PROTOCOLS = ['ws', 'sse'];
const MSGS_PER_BOT = 10;   // messages each bot sends
const SEND_GAP_MS = 200;   // pause between one bot's messages
const WAIT_LOST_MS = 5000; // after sending, how long we wait before calling a message lost
const PING_EVERY_MS = 2000;

/** Wait ms milliseconds. */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** One WebSocket bot: connects to /chat, sends "join", calls onMessage for each JSON it gets. */
async function makeWsBot(name, onMessage) {
  const socket = new WebSocket(`ws://${HOST}/chat`);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('ws connect failed for ' + name));
  });
  socket.onmessage = (event) => onMessage(JSON.parse(event.data));
  socket.send(JSON.stringify({ type: 'join', from: name }));
  // Node's WebSocket answers the server's pings by itself, so no heartbeat code is needed.
  return {
    send: (msg) => socket.send(JSON.stringify(msg)),
    close: () => socket.close(),
  };
}

/** One SSE bot: listens on GET /events/{name}, sends with POST /send/{name}, pings every 2 s. */
async function makeSseBot(name, onMessage) {
  const base = `http://${HOST}`;
  const abort = new AbortController();
  const res = await fetch(`${base}/events/${encodeURIComponent(name)}`, {
    signal: abort.signal,
    headers: { Accept: 'text/event-stream' }, // Javalin only opens the stream with this header
  });
  if (!res.ok) throw new Error('sse connect failed for ' + name);
  readSseStream(res.body, onMessage).catch(() => {}); // runs until we abort
  const post = (path, body) =>
    fetch(`${base}/${path}/${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    }).catch(() => {});
  const pinger = setInterval(() => post('ping'), PING_EVERY_MS);
  return {
    send: (msg) => post('send', JSON.stringify(msg)),
    close: () => { clearInterval(pinger); abort.abort(); },
  };
}

/** Reads the SSE text stream and calls onMessage for every "msg" event (the chat JSON). */
async function readSseStream(body, onMessage) {
  const decoder = new TextDecoder();
  let buffer = '';
  let event = 'message';
  let data = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).replace(/\r$/, '');
      buffer = buffer.slice(nl + 1);
      if (line === '') { // blank line = end of one event
        if (event === 'msg' && data) {
          try { onMessage(JSON.parse(data)); } catch { /* not JSON */ }
        }
        event = 'message';
        data = '';
      } else if (line.startsWith('event:')) {
        event = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        data += (data ? '\n' : '') + line.slice(5).trimStart();
      }
    }
  }
}

/** Runs one test (one protocol, n bots) and returns its numbers. */
async function runTest(protocol, n) {
  const tag = Date.now().toString(36); // unique names per run, so old mailboxes don't mix in
  const names = Array.from({ length: n }, (_, i) => `bot-${protocol}-${n}-${tag}-${i}`);
  const sentAt = new Map();   // message id -> time sent
  const latencies = [];       // ms, one per received message
  const seen = new Set();     // ids already counted (the server may resend)
  let firstSend = 0, lastReceive = 0;
  const bots = [];

  // What a bot does with an incoming message: record latency once, then ack it.
  const handlerFor = (i) => (m) => {
    if (m.type !== 'message' || m.to !== names[i]) return;
    bots[i]?.send({ type: 'ack', id: m.id, from: names[i], to: m.from });
    if (seen.has(m.id) || !sentAt.has(m.id)) return;
    seen.add(m.id);
    lastReceive = performance.now();
    latencies.push(lastReceive - sentAt.get(m.id));
  };

  const make = protocol === 'ws' ? makeWsBot : makeSseBot;
  const made = await Promise.all(names.map((name, i) => make(name, handlerFor(i))));
  bots.push(...made);
  await sleep(1000); // let every join finish on the server

  // Every bot sends its messages at the same time as the others, with a small random start offset.
  firstSend = performance.now();
  await Promise.all(bots.map(async (bot, i) => {
    await sleep(Math.random() * SEND_GAP_MS);
    for (let k = 0; k < MSGS_PER_BOT; k++) {
      const id = `${names[i]}-${k}`;
      sentAt.set(id, performance.now());
      bot.send({ type: 'message', id, from: names[i], to: names[(i + 1) % n], text: `load test ${k}` });
      await sleep(SEND_GAP_MS);
    }
  }));

  // Wait until everything arrived, or until the time is up.
  const deadline = performance.now() + WAIT_LOST_MS;
  while (latencies.length < sentAt.size && performance.now() < deadline) await sleep(50);

  bots.forEach((b) => b.close());
  await sleep(500);
  return summarize(protocol, n, sentAt.size, latencies, firstSend, lastReceive);
}

/** Turns the raw latencies into avg / median / p95 / msgs per second / lost. */
function summarize(protocol, n, sent, latencies, firstSend, lastReceive) {
  const sorted = [...latencies].sort((a, b) => a - b);
  const pick = (p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] : 0);
  const avg = sorted.reduce((s, x) => s + x, 0) / (sorted.length || 1);
  const seconds = Math.max(lastReceive - firstSend, 1) / 1000;
  return {
    protocol, users: n, sent, received: sorted.length, lost: sent - sorted.length,
    avg_ms: avg.toFixed(1), median_ms: pick(0.5).toFixed(1), p95_ms: pick(0.95).toFixed(1),
    msgs_per_sec: (sorted.length / seconds).toFixed(1),
  };
}

/** Runs every protocol x size, prints the table and writes results.csv. */
async function main() {
  const rows = [];
  for (const protocol of PROTOCOLS) {
    for (const n of SIZES) {
      process.stdout.write(`running ${protocol} with ${n} bots... `);
      try {
        const row = await runTest(protocol, n);
        rows.push(row);
        console.log('done');
      } catch (e) {
        console.log('FAILED: ' + e.message);
      }
    }
  }
  console.table(rows);
  if (rows.length) {
    const cols = Object.keys(rows[0]);
    const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => r[c]).join(','))].join('\n') + '\n';
    writeFileSync(new URL('./results.csv', import.meta.url), csv);
    console.log('saved loadtest/results.csv');
  }
  process.exit(0);
}

main();

# Part 3 changes (HTTP+SSE, load test)

## Files changed

### `client/src/net/sse.js` (changed)
- The heartbeat (`POST /ping/{name}` every 2 s) now runs on a **Web Worker timer** instead of `setInterval` on the page.
- Why: Chrome slows page timers in background tabs to about once a minute. The server drops a phone after 8 s of silence, so a background tab was being kicked out. Worker timers are not slowed down like that.
- How: `startPings()` creates a tiny Worker from a Blob (its code is just `setInterval(() => postMessage('tick'), 2000)`). Each tick calls `sendPing()`.
- Fallback: if the Worker can't be created or reports an error, `startFallbackPings()` uses the old plain `setInterval`.
- `stopPings()` stops both kinds and frees the Blob URL.

## Files created

### `loadtest/bots.mjs` (new)
Load test with fake users, no UI. For each protocol (WebSocket and SSE) and each N (10, 50, 100):
- N bots join (WS: `/chat` + `join` message; SSE: `GET /events/{name}`, SSE bots also `POST /ping/{name}` every 2 s).
- Each bot sends 10 messages, 200 ms apart, to the next bot (`{type:'message', id, from, to, text}`; SSE sends with `POST /send/{name}`).
- The receiver acks each message (`{type:'ack', id, from, to}`), the same as the chat page and `demo/measure.html`.
- Latency is the time from send until the other bot receives the message. All bots run in one Node process, so they use the same clock and the one-way time is accurate.
- Lost = sent minus received after a 5 s wait. Messages/sec = received / (last receive minus first send).
- Prints a table and writes `loadtest/results.csv`.
- Note: the SSE request must send `Accept: text/event-stream`, because Javalin won't open the stream without it (browsers' EventSource send it automatically).

### `loadtest/results.csv` (new, made by the script)
Results of one run on localhost:

| protocol | users | sent | lost | avg ms | median ms | p95 ms | msgs/s |
|---|---|---|---|---|---|---|---|
| ws  | 10  | 100  | 0 | 1.1 | 1.0 | 1.4 | 49.6 |
| ws  | 50  | 500  | 0 | 1.3 | 1.1 | 2.7 | 246.2 |
| ws  | 100 | 1000 | 0 | 2.1 | 1.8 | 5.0 | 489.0 |
| sse | 10  | 100  | 0 | 1.9 | 1.6 | 3.1 | 49.4 |
| sse | 50  | 500  | 0 | 1.9 | 1.6 | 3.7 | 247.0 |
| sse | 100 | 1000 | 0 | 3.1 | 2.4 | 8.5 | 492.6 |

msgs/s is limited by the send rate we chose (each bot sends 5 msgs/s), so it isn't the server's maximum. SSE is a bit slower than WS because every message is a new HTTP POST.

## How to run
1. Start the server on port 8080 (it was already running for this test).
2. `node loadtest/bots.mjs` (or `node loadtest/bots.mjs <ip>:8080` for another machine). Needs Node 22 or newer.
3. The table is printed, and the numbers are saved to `loadtest/results.csv`.

## Skipped
- The stats page wasn't part of these tasks, so it is unchanged.
- The Worker heartbeat wasn't tested in a real background tab on a phone (no browser test was run). The code falls back to `setInterval` if the Worker fails.
- Messages are plain (not encrypted). The test measures the protocols, not the crypto. `demo/measure.html` covers encryption cost.

# LAN Chat: real-time messaging over local Wi-Fi

**CSEN 503, Winter 2026** · Repo: github.com/faroukzaki/lan_chat · Team: **Farouk** (server), **Anas** (chat page), **Mohamed** (HTTP + SSE, stats), **Ali** (encryption, groups). Each heading says who wrote it.

## 1. System overview <span class="by">By the whole team</span>

- **Server:** one laptop runs a Java 17 program (`server/`) built on **Javalin** (web server library) and **Jackson** (JSON). It keeps track of who is online and delivers every message.
- **Client:** a React web page (`client/`) that each phone opens in its browser. No app to install.
- **Code:** `server/` (core, groups), `client/src/` (net, chat, crypto, ui), `loadtest/`, `tests/`.

## 2. Network, link and transport layers <span class="by">By Farouk</span>

- **Network/link:** all phones and the laptop join the same Wi-Fi or phone hotspot and get private IPv4 addresses (e.g. laptop `192.168.100.5`). The server listens on `0.0.0.0:8080` and prints its LAN address at start-up, so phones only type that address. We check that the hotspot doesn't block devices from reaching each other (client isolation).
- **Transport:** both protocols run on **TCP**, so bytes arrive complete and in order within one connection. Javalin (Jetty) handles many TCP connections at once; our `ChatServer` methods are `synchronized`, so two phones sending at the same moment can't corrupt its lists.
- **Is the phone still there?** WebSocket phones get a ping every 2 s and the browser answers automatically; SSE phones send `POST /ping` every 2 s. A closed tab is removed immediately; a phone that goes silent (Wi-Fi off) is removed after 8 s. Removing one phone never affects the others.

## 3. Message format (both protocols) <span class="by">By the whole team</span>

- Every message is **one JSON object**. JSON escapes quotes, `\`, new lines and Arabic text, and each WebSocket frame or SSE event carries exactly one message, so messages are never merged or split.

| Field | Meaning |
|---|---|
| `type` | `join` (I'm here), `message`, `ack` (I got it), `users` (who is online), `key`, `group_create`, `groups` |
| `id` | sender name + time in ms, e.g. `zaki-1796917829581`; never reused (two messages in the same ms get +1) |
| `from` / `to` | sender and receiver names (`"server"` is reserved for the server's own acks) |
| `text` | what the user typed (ciphertext when encrypted) |
| `iv`, `group`, `pubkey` | extra fields for encryption and groups (section 7) |

Example: `{"type":"message","id":"zaki-1796646240000","from":"zaki","to":"anas","text":"hi"}`

## 4. Protocol A: WebSocket <span class="by">By Farouk (server) and Anas (page)</span>

- **One TCP connection that stays open both ways** at `ws://<laptop>/chat`. The phone sends `join` first; the server replies with saved keys, the `users` list, the phone's groups, then any **waiting messages**.
- **Delivery rules (no loss, no duplicates):**
    - Server receives a message → keeps it in a **mailbox** → sends the sender an `ack` from `"server"` (one tick ✓).
    - Server passes it on unchanged. The receiver's phone sends an `ack`; the server deletes its copy and forwards the ack to the sender (two ticks ✓✓).
    - Not acked within 3 s → the server sends it again. Not acked by the server → the phone resends with the **same id**.
    - The server delivers each `id` only once; the phone shows each `id` once but **always acks**, so resending stops.
- **Offline:** messages wait in the mailbox until the receiver's next `join`. Real example from our log: batman turned Wi-Fi off → `batman stopped answering` → 4 messages from 007 kept → batman back → 4 acks, each delivered once, in order, no refresh.
- If the same name joins on another device, the old connection is closed with code **4001**.

## 5. Protocol B: HTTP + SSE <span class="by">By Mohamed</span>

- **Receive:** `GET /events/{name}` opens a long-lived stream (Server-Sent Events); the server pushes each message as a `msg` event. Opening the stream counts as `join`.
- **Send:** each message is a normal `POST /send/{name}` with the same JSON. **Heartbeat:** `POST /ping/{name}` every 2 s, timed by a Web Worker so background tabs aren't slowed down.
- Both protocols implement one Java `Connection` interface, so the mailbox, acks, groups and encryption are **shared**, and a WebSocket phone can chat with an SSE phone. The protocol is switched in the page's Settings.

## 6. How the two protocols differ <span class="by">By Mohamed and Farouk</span>

| | WebSocket | HTTP + SSE |
|---|---|---|
| Connections per phone | 1, both directions | 1 stream down + 1 new request per message up |
| Cost of sending | small frame | full HTTP request with headers |
| Order of quick sends | kept (one connection) | can change: in our test, 10 fast sends arrived 2 1 4 5 3 6 7 8 10 9, because separate requests can overtake each other |
| Speed (100 users, avg) | 2.1 ms | 3.1 ms (see section 8) |

## 7. Additional features <span class="by">By Ali</span>

**Feature 1: end-to-end encryption**

- **What:** a message is locked on the sender's phone and unlocked on the receiver's. The server log (`RECV …`) only ever shows ciphertext; changed messages are rejected.
- **How (the key never travels):** each phone makes an **X25519** key pair, kept in `localStorage`, and sends only its public key (`type:"key"`); the server stores and forwards public keys. Diffie–Hellman gives both phones the same secret, **HKDF-SHA256** turns it into a 256-bit **AES-GCM** key, with a new random 12-byte IV per message. `type`, `id`, `from`, `to`, `group` are signed as associated data, so the server can't relabel a message.
- **Library:** noble (`@noble/ciphers`, `curves`, `hashes`), because the browser's `crypto.subtle` only works on https or localhost and our phones use `http://192.168.x.x`.
- **Limits:** a dishonest server could swap public keys (we warn when a key changes and show fingerprints, but checking is manual); metadata (who, when, length) is visible; no forward secrecy; clearing browser data loses the key.

**Feature 2: group chat**

- **What:** groups of 3+ people; every member gets each message exactly once, including members who were offline; group messages never appear in 1-to-1 chats.
- **How (one locked copy per member):** the server (`GroupStore`) only stores who is in each group and sends each phone its groups when it joins. The sender's phone sends one encrypted copy per member with id `<id>-<member>`, so the normal mailbox, acks and duplicate checks work with no extra server code.
- **Limits:** sending cost grows with group size (N−1 copies); no removing members; groups and waiting messages are kept in memory, so a server restart forgets them; the server doesn't check that the sender is a member.

## 8. Performance evaluation <span class="by">By Mohamed (metrics 1, 2), Ali and Farouk (metric 3)</span>

**Metrics 1 and 2: scalability and protocol comparison** (Mohamed, `loadtest/bots.mjs`)

- **Setup:** N fake users in one Node process on the laptop (localhost, no Wi-Fi), each sending 10 messages 200 ms apart to the next; ≈115-byte plain JSON; the receiver acks. Latency = send → receive on one clock.

| Users | Messages | WS avg / p95 (ms) | SSE avg / p95 (ms) | Lost |
|---|---|---|---|---|
| 10 | 100 | 1.1 / 1.4 | 1.9 / 3.1 | 0 |
| 50 | 500 | 1.3 / 2.7 | 1.9 / 3.7 | 0 |
| 100 | 1000 | 2.1 / 5.0 | 3.1 / 8.5 | 0 |

- **Scalability:** 10 → 100 users adds only ≈1 ms on average and loses nothing; the slowest 5% grow more (p95 1.4 → 5.0 ms), likely from messages queuing in the synchronized server.
- **Protocols:** SSE is ≈1 ms slower at every size: each message is a new HTTP request with headers, vs a small frame on WebSocket's open connection.

**Metric 3: encrypted vs plain** (Ali's `demo/measure.html`)

- **Setup:** iPhone (sender) → server laptop → second laptop (receiver: decrypts, acks) → back to the iPhone, all on home Wi-Fi; 20 messages of 50 characters, 100 ms apart, WebSocket; round trip timed on the iPhone (run by Farouk, 10 Dec).

| Run | Avg (ms) | Median (ms) | Min / max (ms) | Lost | Bytes/message |
|---|---|---|---|---|---|
| iPhone over Wi-Fi, plain | 17.1 | 17.0 | 11 / 35 | 0 of 20 | 139 |
| iPhone over Wi-Fi, encrypted | 18.4 | 18.0 | 14 / 27 | 0 of 20 | 201 (+45%) |

- **Result:** over real Wi-Fi, encryption adds only ≈1.3 ms (17.1 → 18.4 ms, about 8%), and nothing was lost (laptop-only baseline, two tabs: 2.3 vs 2.9 ms). The Wi-Fi trip (≈17 ms) is far bigger than the crypto itself (≈0.04 ms to encrypt, 0.03 ms to decrypt), so the extra time comes mostly from the 62 extra bytes (base64, 16-byte tag, 12-byte IV).

## 9. Testing <span class="by">By Farouk</span>

**Manual tests**, 3 users: laptop browser, second browser profile, iPhone (Safari) on home Wi-Fi.

| Test | What we did | Result |
|---|---|---|
| Distinct chats | zaki ↔ batman conversation, then checked 007's screen | 007 never saw it ✓ |
| Offline sync | iPhone in airplane mode **and Wi-Fi off** (airplane mode alone kept Wi-Fi on); sent 1, 2, 3 to it | Page showed "No connection"; one tick while away; after Wi-Fi came back 1, 2, 3 arrived by themselves, in order, once, then two ticks ✓ |
| Encapsulation | Sent Arabic, "quotes", {braces}, pipe, backslash, typed \n and \t, and a second line | Arrived exactly as typed on the iPhone ✓ |
| Encryption | Read the server log while chatting | Phones show text, server only shows ciphertext + `iv` ✓ |

**Automated test:** `tests/grading-check.mjs` runs fake phones against the server: **38/38 checks passed** (quick sends, repeated ids, a silent phone, both protocols, groups, encryption).

![Chat page and server log](report-screenshot.png)

*Figure: the laptop's chat page: separate chats, two ticks, locks, batman offline.*

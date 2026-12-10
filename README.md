# LAN Chat

A real-time chat app that works on one Wi-Fi network, like a mini WhatsApp with no internet.
One laptop runs the server; everyone's phone opens the chat page in its browser.
CSEN 503 (Communication Networks) project, Winter 2026.

**Team:** Farouk (server), Anas (chat page), Mohamed (HTTP + SSE, stats), Ali (encryption, groups).
**Report:** [`docs/report.pdf`](docs/report.pdf) (design, protocols, features, performance).

## What it does
- 1-to-1 chats and group chats, with sent ✓ and delivered ✓✓ ticks
- Messages wait on the server for phones that are offline and arrive when they reconnect (no refresh)
- No lost and no repeated messages (acks, resending, duplicate check by message id)
- Two protocols: **WebSocket** and **HTTP + SSE** (switch in the page's Settings)
- End-to-end encryption (X25519 + AES-GCM): the server only sees scrambled text
- Live server stats page: phones online, messages and bytes per second

## Folders
| Folder | What's inside |
|---|---|
| `server/` | Java server (Javalin). `core/`: delivery, WebSocket, HTTP + SSE, stats. `groups/`: group chat |
| `client/` | React chat page. `src/net`: protocols, `src/chat`: acks and ticks, `src/crypto`: encryption, `src/ui`: screens |
| `tests/` | `grading-check.mjs`: checks the grading sheet with fake phones (38/38 passed) |
| `loadtest/` | `bots.mjs`: speed test with 10, 50 and 100 fake users |
| `demo/` | `measure.html`: encrypted vs plain timing on real phones |
| `docs/` | Report (PDF) and design notes for each part |

## How to run it

**You need:** Java 17 or newer, Node.js 22 or newer, and VS Code with the Java extensions. The laptop and all phones must be on the **same Wi-Fi or hotspot**.

**1. Start the server** (port 8080)
Open the `lan_chat` folder in VS Code, open `server/src/main/java/lanchat/Main.java` and click **Run** above `main`.
The terminal prints `Server is running!` and the laptop's address. If Windows Firewall asks, allow Java on **private networks**.

**2. Start the chat page** (port 5173). In a second terminal:
```
cd client
npm install
npm run dev
```
`npm install` is only needed the first time. Vite prints a `Network:` address such as `http://192.168.1.5:5173`.
If PowerShell says "running scripts is disabled", run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.

**3. Open it on the phones:** type the `Network:` address in each phone's browser, enter a name, and chat.

**4. Server stats:** open `http://<laptop address>:8080/stats.html` (updates every second).

## Testing and measuring (server must be running)
- Grading checks: `node tests/grading-check.mjs` (results saved to `tests/results.txt`)
- Load test: `node loadtest/bots.mjs` (results saved to `loadtest/results.csv`)
- Encrypted vs plain on phones: run `npx http-server -p 8000 -c-1` in the `lan_chat` folder, then open `http://<laptop address>:8000/demo/measure.html` on two devices (one Receiver, one Sender)

## Tips for the demo
- Set every phone's auto-lock to about 10 minutes, so phones don't disconnect.
- For the offline test, check that airplane mode also turns **Wi-Fi off** (some phones keep Wi-Fi on).
- Some hotspots block devices from reaching each other ("client isolation"). Test with the same hotspot before the demo.

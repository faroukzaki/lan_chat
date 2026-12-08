# Chat page (Anas)

The React page people open on their phones.

## How to run it
1. Start Zaki's server first (`server/.../Main.java`, port 8080).
2. In this folder: `npm install` once, then `npm run dev`.
3. Vite prints a `Network:` address like `http://192.168.1.5:5173`. Open that on every phone on the same Wi-Fi.

Vite passes `/chat` on to the server, so the page always connects to `ws://<same address>/chat`.
If the server runs on another laptop: `LANCHAT_SERVER=http://192.168.1.20:8080 npm run dev`.

Fonts are bundled, so the page looks right on a hotspot with no internet.

## The files
| File | Job |
|---|---|
| `src/net/websocket.js` | Protocol 1 on the phone: connect, join, send, reconnect after airplane mode, stop on close code 4001 |
| `src/net/transports.js` | The list of protocols. Mohamed adds HTTP + SSE here, and Settings shows it |
| `src/chat/ChatClient.js` | Acks, repeats, resends, ticks, encryption calls, groups, saving to localStorage |
| `src/ui/*` | The screens: name, people list, chat, new chat, new group, settings, encryption info |
| `src/crypto/*` | Ali's encryption (not touched here) |

## What the page does with each message
- **Sending:** the id is `name-time`, and two quick messages never share one. The message stays in an outbox and goes out again every 3 s with the same id until the server acks it.
- **Ticks:** clock = not at the server yet, one tick = the server has it, two ticks = it's on their phone. Tap a message to see its id and, in a group, who has it.
- **Receiving:** every message is acked, even a repeat, but each id is shown only once.
- **Airplane mode:** the page notices the network coming back and opens a new socket, sends `join` and its key again, then resends anything unconfirmed. No refresh.
- **Encryption:** sends its key after every `join`, locks each message with Ali's `encryptMessage` / `encryptForGroup`, and holds a message if the other person's key hasn't arrived yet. If someone's key changes, it shows a warning. Fingerprints are in the chat's info panel.
- **Groups:** a message with `group` only ever goes into that group's chat. The ticks follow the slowest member.
- **Same name twice:** the older tab steps aside and offers "Use here instead" rather than reconnecting by itself.

Settings has an encryption switch, for comparing plain and encrypted messages in the report.

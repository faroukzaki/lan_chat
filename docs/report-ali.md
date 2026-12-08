# Report section: additional features (Ali)

> Drop-in text for the PDF. Bullets only, about one page. Numbers marked **TODO** come from `demo/measure.html` on our real phones.

## Feature 1: End-to-end encryption

**What it does**
- A message is locked on the sender's phone and unlocked only on the receiver's phone.
- The server stores and forwards ciphertext only; its log (`RECV …`) never shows the text.
- If anyone changes a message on the way (text, sender, receiver, id or group), the receiver rejects it.

**How it works (main design decision: the key never travels)**
- Each phone makes an **X25519** key pair once and keeps it in `localStorage`, so it survives a refresh or airplane mode.
- Phones send only their **public** key (`{"type":"key"}`). The server saves the latest key per user and gives every key to each new joiner.
- **Diffie–Hellman:** my private key + your public key = your private key + my public key, so both phones compute the same secret without sending it.
- **HKDF-SHA256** turns that secret into a 256-bit key for **AES-256-GCM**, with a new random 12-byte IV for every message.
- GCM also checks `type`, `id`, `from`, `to` and `group` ("associated data"), so the server can't re-label a message.
- **Library:** noble (`@noble/ciphers`, `@noble/curves`, `@noble/hashes`). The browser's `crypto.subtle` only works on https or localhost, and our phones use `http://192.168.x.x`.
- Code: `client/src/crypto/e2e.js`: `#addPeer` (key exchange), `encryptMessage` and `decryptMessage`.

**Known limits**
- **Man in the middle:** the server relays the public keys, so a dishonest server could swap them. We warn when a known person's key changes and show fingerprints, but checking them is manual.
- **Metadata is visible:** who talks to whom, when, and the message length.
- **No forward secrecy:** keys never change, so a stolen phone key unlocks old messages.
- **Clearing browser data loses the key:** messages still waiting for that phone can't be read anymore.

## Feature 2: Group chat

**What it does**
- Anyone can create a group of three or more people. Every member gets each group message, including members who were offline, exactly once.
- Group messages appear only in the group's chat, never in 1-to-1 chats.

**How it works (main design decision: one locked copy per member)**
- **Server** (`server/.../groups/GroupStore.java`) only remembers who is in each group:
  - it handles `group_create`
  - it sends `groups` to every member
  - it sends each phone its groups again whenever that phone joins
  - it plugs into the core through `addType` and `addJoinStep`
- **Sender's phone** (`client/src/crypto/group.js`) makes **one copy per member**, each locked with that member's own key. Each copy has its own id (`<id>-<member>`).
- Each copy is a normal 1-to-1 message, so the existing ack, resend, offline storage and duplicate check work for groups with **no extra server code**, and group messages stay end-to-end encrypted.
- The receiving phone sees the `group` field and puts the message in that group's chat.

**Known limits**
- **The sender's cost grows with the group size:** it encrypts and sends N−1 copies. WhatsApp and Signal avoid this with "sender keys".
- **No leaving or removing members.** A removed member would still hold the pairwise keys.
- **Groups are kept in memory:** restarting the server forgets them (same as waiting messages).
- **The server doesn't check that the sender is a member** of the group they write to.

## Performance: encrypted vs plain (one of our three metrics)

**Setup**
- **Device:** phone A (sender) and phone B (receiver) on the same hotspot, with the laptop running the server. Protocol: WebSocket.
- **Messages:** 50 characters, 20 per run, sent one at a time 100 ms apart.
- **What we measure:** the round trip **A encrypts → server → B decrypts → B acks → server → A**, timed on A's clock. The phones' clocks aren't in sync, so a one-way time can't be measured directly.
- Tool: `demo/measure.html`.

| Run | n | avg ms | median | min | max | lost | bytes/msg |
|---|---|---|---|---|---|---|---|
| plain | 20 | **TODO** | | | | | ~139 |
| encrypted | 20 | **TODO** | | | | | ~201 |

Baseline, same tool but both ends in two tabs on the laptop (no Wi-Fi): plain 2.3 ms avg (median 2.4), encrypted 2.9 ms avg (median 2.7), 0 lost out of 20 each.

**Cost of encryption alone** (laptop browser, no network):
- **Time:** about 0.04 ms to encrypt and 0.03 ms to decrypt one message.
- **Size:** +62 bytes per 50-character message (139 → 201 bytes, +45%). This comes from base64, the 16-byte GCM tag and the 12-byte IV.

**Group sending cost** (sender's encryption time per message, laptop):

| Group size | copies | encrypt all (ms) | bytes sent |
|---|---|---|---|
| 3 | 2 | 0.31 | 408 |
| 10 | 9 | 0.44 | 1836 |
| 50 | 49 | 1.84 | 10076 |

**Explanation**
- Encryption takes well under 0.1 ms, while a Wi-Fi round trip takes several milliseconds. So the difference between encrypted and plain comes mostly from the extra bytes, and in the round trip it should be small. **TODO:** confirm with the phone numbers above.
- The sender's group cost grows in a straight line with the number of members (one copy each), but stays under 2 ms even for 50 members.

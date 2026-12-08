# Encryption and group chat (Ali)

## New JSON names (please check before using)

Everything we already agreed on stays the same. Encryption only **adds** fields and types.

| Message | Who sends it | Example |
|---|---|---|
| Public key | each phone, right after `join` (and again after reconnecting) | `{"type":"key","from":"ali","pubkey":"<base64, 32 bytes>"}` |
| Encrypted 1-to-1 message | phone | `{"type":"message","id":"ali-1796646240000","from":"ali","to":"zaki","text":"<base64 ciphertext>","iv":"<base64, 12 bytes>"}` |
| Create group | phone | `{"type":"group_create","from":"ali","group":"g1","name":"Team","members":["ali","zaki","anas"]}` |
| Group list | server → phone, after `join` and when a group changes | `{"type":"groups","groups":[{"group":"g1","name":"Team","members":["ali","zaki","anas"]}]}` |
| Encrypted group message | phone, **one copy per member** | `{"type":"message","id":"ali-1796646240000-zaki","from":"ali","to":"zaki","group":"g1","text":"...","iv":"..."}` |

- `text` is still the field for the message; it just holds scrambled text now. A message **without** `iv` is plain text (we keep that for the encrypted-vs-plain comparison).
- `ack` doesn't change.

## What this means for each part

**Zaki (server)**
- `key`: send it on to everyone online **and save the latest one for each user**. When someone joins, send them every saved key, so they can talk to people who are offline.
- `message`: no change. The server doesn't need to read `text`, `iv` or `group`. Send them on exactly as they arrived.
- Each group copy has its own `id` (the message id plus `-member`), so your ack, offline and repeat logic works for groups without changes.
- ⚠ **Grading needs a server log:** for the encryption check, the TA looks at the server log while a message is sent. Print every message the server receives to the console, e.g. `System.out.println("RECV " + json)`, so the TA can see that `text` is scrambled.
- Groups: `server/src/main/java/lanchat/groups/GroupStore.java`. It plugs in through `server.addType("group_create", …)` and `server.addJoinStep(…)`, so the core code doesn't change; `Main.java` only has the one line `new GroupStore(server);`. It saves each group, sends `groups` to every member when a group is created, and sends each phone its groups whenever it joins. It prints `GROUP …` when a group is created.

**Anas (chat page)**
- When the socket opens: send `session.keyMessage()` after `join`.
- When a `key` message arrives: call `session.handleKeyMessage(msg)`. If it returns `changed: true`, show a warning such as "Zaki's key changed".
- Before sending: `session.encryptMessage(msg)`. For a group: `encryptForGroup(session, msg, members).copies`, and send each copy.
- ⚠ **Grading check:** a message that has a `group` field goes **only** into that group's chat, never into the 1-to-1 chat with `from`. The TA checks this.
- If `missingKeys` isn't empty, hold the message for those members and send it when their `key` arrives. Otherwise they never get it.
- After receiving a `message`: `session.decryptMessage(msg)`. It throws if someone changed the message, so show "couldn't decrypt" instead of the text.
- Optional: show each person's fingerprint (`session.fingerprint(name)`) on their chat screen.

**Mohamed (HTTP + SSE)**
- No change. Encryption happens before the message reaches the protocol code, so it's the same JSON over both protocols.

## Install in the React app
```
npm install @noble/ciphers @noble/curves @noble/hashes
```
The files go in `client/src/crypto/` (`e2e.js`, `group.js`).

## How it works (for the report and the oral defense)
- **X25519 Diffie–Hellman:** each phone has a private key (it never leaves the phone) and a public key (sent through the server). `myPrivate + theirPublic` gives the same secret on both phones. The server only sees public keys, and those can't be used to work out the secret.
- **HKDF-SHA256:** turns that secret into a proper 256-bit AES key.
- **AES-256-GCM:** encrypts the text. It also adds a 16-byte tag, so any change to the message makes decryption fail. We include `type|id|from|to|group` in that check ("associated data"), so the server can't change who a message is from or which group it belongs to either.
- **Random 12-byte IV per message:** with GCM, reusing an IV with the same key breaks the security.
- **Why noble and not `crypto.subtle`:** the browser only offers `crypto.subtle` on https or localhost. Our phones use `http://192.168.x.x`.
- **Keys are saved in `localStorage`**, so after a refresh or airplane mode the phone can still read messages that waited on the server.

## Limits (say these before the TA asks)
- **Man in the middle:** the server passes the public keys along, so a dishonest server could swap them. The fix is to compare fingerprints on both phones. We warn when a key changes, but we don't check fingerprints automatically.
- **Metadata:** the server still sees who talks to whom, when, and how long each message is.
- **No forward secrecy:** keys stay the same. If a phone's private key is stolen, old messages can be decrypted.
- **Clearing browser data** deletes the key. Messages that were still waiting for that phone can't be read anymore.
- **Groups:** the sender encrypts N−1 copies, so sending gets slower as groups get bigger (WhatsApp uses "sender keys" to avoid that). Anyone removed from a group still has the pairwise keys.

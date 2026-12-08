# Server core (Zaki)

## How to run it
1. Open the `lan_chat` folder in VS Code (you need Java 17 or newer and the Java extensions).
2. Open `server/src/main/java/lanchat/Main.java` and click **Run** above `main`.
3. The terminal shows the address to open on the laptop and on phones.

`/test.html` is a small chat for testing the server without the React page.

## The files
| File | Job |
|---|---|
| `Main.java` | Starts everything |
| `core/ChatServer.java` | The brain: who is online and who gets each message |
| `core/Mailbox.java` | Keeps each message until the receiver acks it |
| `core/ChatSocket.java` | Protocol 1 (WebSocket). Passes events to `ChatServer` |
| `core/Connection.java` | What any connected phone can do, whichever protocol it uses |
| `core/Messages.java` | Reads JSON, and builds the server's own messages |

## What happens to a message
1. The sender's phone sends it. The server saves it and answers with an `ack` from `"server"`.
2. If the receiver is online, the server passes it on exactly as it arrived. If not, it waits.
3. The receiver's phone sends an `ack`. The server deletes its copy and passes the ack to the sender.
4. If no ack comes within 3 seconds and the receiver is online, the server sends it again.
5. If the same `id` arrives twice, the server acks it again but doesn't deliver it again.

When someone joins, they get this, in order: saved keys, who is online, extra join steps (groups), waiting messages.

A phone is asked "are you there?" every 2 seconds. After 8 seconds without an answer, it's removed from the online list.

## What this means for each part

**Anas (chat page)**
- Connect to `ws://<laptop>:8080/chat` and send `join` first. Send `join` again after every reconnect.
- Ack every `message` you receive, even a repeat, or the server keeps sending it.
- `users` only lists people who are **online**. Keep the chat of someone who goes offline, so you can still write to them.
- If the connection closes with code **4001**, the same name joined somewhere else. Don't reconnect by yourself, or the two pages keep kicking each other out.
- Make sure two quick messages can't get the same `id`. If they do, the second one is treated as a repeat and lost. `test.html` shows one way to do it.
- `test.html` also shows reconnecting after airplane mode.

**Mohamed (HTTP + SSE and stats)**
- Make a class that implements `Connection`, then call the same methods that `ChatSocket` uses: `join`, `receive`, `heardFrom` and `leave`. Saving, acks and repeats then work without extra code.
- `send` must not wait for the phone, or it holds up everyone.
- There are no pongs in SSE. Let the phone send a small request every 2 seconds, and call `heardFrom(name)`.
- For the stats: `onlineNames()`, `messageCount()` and `byteCount()`. The last two are totals, so messages per second = the difference between two readings.

**Ali (groups and encryption)**
- `key` messages are saved and passed on, and new phones get all saved keys when they join.
- Every message is printed as `RECV ...`, so the TA can see that `text` is scrambled.
- To plug in `GroupStore` without changing the core:
```java
server.addType("group_create", message -> { /* save the group, tell the members */ });
server.addJoinStep(name -> { /* server.sendTo(name, their groups as JSON) */ });
```

## Limits
- Messages are kept in memory, so restarting the server loses the ones still waiting.
- There are no passwords, so anyone on the Wi-Fi can join with any name.
- If the sender is offline when their message is delivered, they don't get the "delivered" ack later.

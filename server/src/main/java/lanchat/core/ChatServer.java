package lanchat.core;

import com.fasterxml.jackson.databind.JsonNode;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

/**
 * The brain of the server: who is online, and who gets each message.
 * It doesn't know about WebSocket or HTTP. Those call the methods here.
 *
 * Every public method is "synchronized", which means only one runs at a time.
 * Two phones can send at the same moment without mixing up our maps.
 */
public class ChatServer {

    /** A phone that says nothing for this long is gone (airplane mode, for example). */
    private static final long SILENT_LIMIT_MS = 8_000;

    /** If a phone is online but hasn't acked a message for this long, send it again. */
    private static final long RESEND_AFTER_MS = 3_000;

    /** An online phone, and when we last heard from it. */
    private static class Phone {
        final Connection connection;
        long lastHeard = System.currentTimeMillis();

        Phone(Connection connection) {
            this.connection = connection;
        }
    }

    /** name -> phone, for everyone online right now */
    private final Map<String, Phone> online = new LinkedHashMap<>();

    /** name -> their latest public key message, for encryption */
    private final Map<String, String> savedKeys = new LinkedHashMap<>();

    /** Messages that haven't been acked yet */
    private final Mailbox mailbox = new Mailbox();

    /** Extra message types and join steps that other parts add, like groups */
    private final Map<String, Consumer<JsonNode>> extraTypes = new HashMap<>();
    private final List<Consumer<String>> extraJoinSteps = new ArrayList<>();

    /** Totals for the stats page */
    private long messageCount = 0;
    private long byteCount = 0;

    /** Check on all phones once a second, in the background. */
    public void start() {
        ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(task -> {
            Thread thread = new Thread(task, "phone-checker");
            thread.setDaemon(true);
            return thread;
        });
        timer.scheduleAtFixedRate(() -> {
            try {
                checkPhones();
            } catch (RuntimeException e) {
                // Without this, one error would stop the timer forever
                System.out.println("Problem while checking phones: " + e);
            }
        }, 1, 1, TimeUnit.SECONDS);
    }

    // ---------- What the protocols call ----------

    /** Someone joined, or came back. */
    public synchronized void join(String name, Connection connection) {
        Phone old = online.put(name, new Phone(connection));
        if (old != null && old.connection != connection) {
            old.connection.closeReplaced();
        }
        System.out.println(name + " joined. Online: " + online.keySet());

        // Keys go first, because the phone needs them to read the waiting messages
        savedKeys.forEach((owner, key) -> {
            if (!owner.equals(name)) {
                sendTo(name, key);
            }
        });
        sendUsersToAll();
        extraJoinSteps.forEach(step -> step.accept(name));

        for (Mailbox.Waiting message : mailbox.waitingFor(name)) {
            deliver(name, message);
        }
    }

    /** A phone sent something (anything except "join"). */
    public synchronized void receive(String text) {
        System.out.println("RECV " + text);

        JsonNode message = Messages.read(text);
        if (message == null) {
            System.out.println("That isn't valid JSON, so we ignore it");
            return;
        }

        String type = Messages.get(message, "type");
        switch (type) {
            case "message" -> handleMessage(message, text);
            case "ack" -> handleAck(message, text);
            case "key" -> handleKey(message, text);
            default -> {
                Consumer<JsonNode> extra = extraTypes.get(type);
                if (extra != null) {
                    extra.accept(message);
                } else {
                    System.out.println("Unknown type: " + type);
                }
            }
        }
    }

    /** A phone showed that it's still there. */
    public synchronized void heardFrom(String name) {
        Phone phone = online.get(name);
        if (phone != null) {
            phone.lastHeard = System.currentTimeMillis();
        }
    }

    /** A connection closed. */
    public synchronized void leave(String name, Connection connection) {
        Phone phone = online.get(name);
        // If they already came back on a new connection, keep the new one
        if (phone != null && phone.connection == connection) {
            online.remove(name);
            System.out.println(name + " left. Online: " + online.keySet());
            sendUsersToAll();
        }
    }

    // ---------- What other parts can use (groups, stats) ----------

    /** Run this code when a message with this type arrives, e.g. "group_create". */
    public synchronized void addType(String type, Consumer<JsonNode> code) {
        extraTypes.put(type, code);
    }

    /** Run this code each time someone joins. It gets their name. */
    public synchronized void addJoinStep(Consumer<String> code) {
        extraJoinSteps.add(code);
    }

    /** Send JSON to one person, if they're online. It isn't kept if they're offline. */
    public synchronized void sendTo(String name, String json) {
        Phone phone = online.get(name);
        if (phone != null) {
            phone.connection.send(json);
        }
    }

    public synchronized List<String> onlineNames() {
        return new ArrayList<>(online.keySet());
    }

    /** How many chat messages we accepted since the server started. */
    public synchronized long messageCount() {
        return messageCount;
    }

    /** How many bytes those messages were. */
    public synchronized long byteCount() {
        return byteCount;
    }

    // ---------- The three message types ----------

    private void handleMessage(JsonNode message, String text) {
        String id = Messages.get(message, "id");
        String from = Messages.get(message, "from");
        String to = Messages.get(message, "to");
        if (id.isBlank() || from.isBlank() || to.isBlank()) {
            System.out.println("Message without id, from or to, so we ignore it");
            return;
        }

        // 1. Keep it. If we already had this id, the sender is just repeating it.
        Mailbox.Waiting saved = mailbox.add(to, id, text);

        // 2. Tell the sender we have it, even if it's a repeat: they may have missed our first ack.
        sendTo(from, Messages.serverAck(id, from));

        // 3. Pass it on, if it's new and the receiver is online. If not, it waits for them to join.
        if (saved != null) {
            messageCount++;
            byteCount += text.getBytes(StandardCharsets.UTF_8).length;
            deliver(to, saved);
        }
    }

    /** The receiver's phone has the message: stop keeping it, and tell the sender. */
    private void handleAck(JsonNode ack, String text) {
        String receiver = Messages.get(ack, "from");
        String sender = Messages.get(ack, "to");
        if (mailbox.remove(receiver, Messages.get(ack, "id"))) {
            sendTo(sender, text);
        }
    }

    /** A public key: save the latest one, and pass it to everyone else online. */
    private void handleKey(JsonNode key, String text) {
        String owner = Messages.get(key, "from");
        if (owner.isBlank()) {
            return;
        }
        savedKeys.put(owner, text);
        for (String name : online.keySet()) {
            if (!name.equals(owner)) {
                sendTo(name, text);
            }
        }
    }

    // ---------- Helpers ----------

    /** Send a kept message, if the receiver is online. It's passed on exactly as it arrived. */
    private void deliver(String to, Mailbox.Waiting message) {
        if (online.containsKey(to)) {
            message.lastSent = System.currentTimeMillis();
            sendTo(to, message.json);
        }
    }

    private void sendUsersToAll() {
        String users = Messages.users(online.keySet());
        for (String name : online.keySet()) {
            sendTo(name, users);
        }
    }

    /** Runs every second: remove phones that went silent, and resend what wasn't acked. */
    private synchronized void checkPhones() {
        long now = System.currentTimeMillis();

        // We loop over a copy, because leave() changes the real map
        for (Map.Entry<String, Phone> entry : new ArrayList<>(online.entrySet())) {
            String name = entry.getKey();
            Phone phone = entry.getValue();

            if (now - phone.lastHeard > SILENT_LIMIT_MS) {
                System.out.println(name + " stopped answering");
                leave(name, phone.connection);
                phone.connection.closeSilent();
                continue;
            }
            for (Mailbox.Waiting message : mailbox.waitingFor(name)) {
                if (now - message.lastSent > RESEND_AFTER_MS) {
                    deliver(name, message);
                }
            }
        }
    }
}

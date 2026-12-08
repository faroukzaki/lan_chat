package lanchat.core;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Keeps every message until the receiver's phone says "I got it" (an ack).
 * This is why nothing gets lost when someone is offline.
 *
 * Only ChatServer uses it, one call at a time, so normal maps are safe here.
 */
class Mailbox {

    /** One message that hasn't been acked yet. */
    static class Waiting {
        final String json;   // exactly as the sender wrote it
        long lastSent = 0;   // when we last sent it, in milliseconds

        Waiting(String json) {
            this.json = json;
        }
    }

    /** name -> (message id -> message). A LinkedHashMap keeps them in the order they came. */
    private final Map<String, Map<String, Waiting>> waiting = new HashMap<>();

    /** Every id we have ever accepted, so a repeated message isn't delivered twice. */
    private final Set<String> seenIds = new HashSet<>();

    /** Keep a message for someone. Gives null if we already had this id. */
    Waiting add(String to, String id, String json) {
        if (!seenIds.add(id)) {
            return null;
        }
        Waiting message = new Waiting(json);
        waiting.computeIfAbsent(to, name -> new LinkedHashMap<>()).put(id, message);
        return message;
    }

    /** The receiver got it, so we can forget it. Gives false if it wasn't waiting. */
    boolean remove(String to, String id) {
        Map<String, Waiting> messages = waiting.get(to);
        return messages != null && messages.remove(id) != null;
    }

    /** Everything still waiting for this person, oldest first. */
    List<Waiting> waitingFor(String name) {
        return new ArrayList<>(waiting.getOrDefault(name, Map.of()).values());
    }
}

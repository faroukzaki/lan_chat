package lanchat.core;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.util.Collection;

/** Reads JSON, and builds the messages that the server itself sends. */
public class Messages {

    private static final ObjectMapper JSON = new ObjectMapper();

    /** JSON text -> something Java can read. Gives null if it isn't a JSON object. */
    public static JsonNode read(String text) {
        try {
            JsonNode message = JSON.readTree(text);
            return message != null && message.isObject() ? message : null;
        } catch (JsonProcessingException e) {
            return null;
        }
    }

    /** One value from a message, like "from". Gives "" if it isn't there. */
    public static String get(JsonNode message, String name) {
        return message.path(name).asText("");
    }

    /** {"type":"ack","id":...,"from":"server","to":...} = "the server has your message" */
    static String serverAck(String id, String to) {
        ObjectNode ack = JSON.createObjectNode();
        ack.put("type", "ack");
        ack.put("id", id);
        ack.put("from", "server");
        ack.put("to", to);
        return ack.toString();
    }

    /** {"type":"users","users":[...]} = who is online */
    static String users(Collection<String> names) {
        ObjectNode users = JSON.createObjectNode();
        users.put("type", "users");
        names.forEach(users.putArray("users")::add);
        return users.toString();
    }
}

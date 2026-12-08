package lanchat.groups;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import lanchat.core.ChatServer;
import lanchat.core.Messages;

import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * GroupStore: the server's side of group chat (owner: Ali).
 *
 * The server only REMEMBERS who is in each group. It never reads or copies
 * group messages: the sender's phone makes one locked copy per member
 * (client/src/crypto/group.js), and each copy travels like a normal 1-to-1
 * message. So acks, resending and offline delivery for groups are Zaki's
 * normal code, with nothing extra here.
 *
 * Messages it handles:
 *   phone  -> server: {"type":"group_create","from":"ali","group":"ali-g1796...","name":"Team","members":["ali","zaki","anas"]}
 *   server -> phone:  {"type":"groups","groups":[{"group":"ali-g1796...","name":"Team","members":["ali","zaki","anas"]}]}
 *
 * When does a phone get "groups"?
 *   - right after a group it is in is created (if it is online)
 *   - every time it joins, so a member who was offline learns about the group
 *
 * Threads: ChatServer calls our code from inside its own synchronized methods,
 * so only one of these runs at a time. That is why this class needs no locks.
 */
public class GroupStore {

    private static final ObjectMapper JSON = new ObjectMapper();

    /** One group: its id, the name people see, and who is in it. */
    private record Group(String id, String name, List<String> members) {
    }

    /** group id -> group. Kept in memory, like the server's waiting messages. */
    private final Map<String, Group> groups = new LinkedHashMap<>();

    private final ChatServer server;

    /** Plugs groups into the server. Main.java only needs: new GroupStore(server); */
    public GroupStore(ChatServer server) {
        this.server = server;
        server.addType("group_create", this::create);
        server.addJoinStep(this::sendGroupsTo);
    }

    /** A phone asked to create a group. */
    private void create(JsonNode message) {
        String id = Messages.get(message, "group").trim();
        String from = Messages.get(message, "from").trim();
        String name = Messages.get(message, "name").trim();
        if (id.isEmpty() || from.isEmpty()) {
            System.out.println("group_create without group or from, so we ignore it");
            return;
        }

        // Phones send group_create again after reconnecting until they see the group
        // in a "groups" list. So a repeat is normal: answer it, don't create it twice.
        if (groups.containsKey(id)) {
            sendGroupsTo(from);
            return;
        }

        // The creator is always a member. A Set removes names listed twice.
        Set<String> members = new LinkedHashSet<>();
        members.add(from);
        for (JsonNode member : message.path("members")) {
            String memberName = member.asText("").trim();
            if (!memberName.isEmpty()) {
                members.add(memberName);
            }
        }
        if (members.size() < 2) {
            System.out.println("Group " + id + " has nobody but its creator, so we ignore it");
            return;
        }

        Group group = new Group(id, name.isEmpty() ? "Group" : name, List.copyOf(members));
        groups.put(id, group);
        System.out.println("GROUP " + id + " \"" + group.name() + "\" created by " + from + ": " + group.members());

        // Tell every member. Offline members get it from addJoinStep when they come back.
        for (String member : group.members()) {
            sendGroupsTo(member);
        }
    }

    /** Send someone the list of all groups they are in (an empty list is fine). */
    private void sendGroupsTo(String name) {
        server.sendTo(name, groupsMessage(name));
    }

    /** Builds {"type":"groups","groups":[...]} with only the groups this person is in. */
    private String groupsMessage(String name) {
        ObjectNode out = JSON.createObjectNode();
        out.put("type", "groups");
        ArrayNode list = out.putArray("groups");
        for (Group group : groups.values()) {
            if (group.members().contains(name)) {
                ObjectNode item = list.addObject();
                item.put("group", group.id());
                item.put("name", group.name());
                ArrayNode members = item.putArray("members");
                group.members().forEach(members::add);
            }
        }
        return out.toString();
    }
}

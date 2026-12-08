package lanchat.core;

import com.fasterxml.jackson.databind.JsonNode;
import io.javalin.websocket.WsCloseContext;
import io.javalin.websocket.WsConnectContext;
import io.javalin.websocket.WsContext;
import io.javalin.websocket.WsMessageContext;
import io.javalin.websocket.WsPongContext;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * Protocol 1: WebSocket.
 * Javalin runs these methods when something happens, and we pass it on to ChatServer.
 */
public class ChatSocket {

    /** Close codes. The chat page must NOT reconnect by itself after REPLACED. */
    private static final int REPLACED = 4001;
    private static final int SILENT = 4002;

    /** One phone connected over WebSocket. */
    private static class PhoneSocket implements Connection {
        final WsContext socket;
        volatile String name = "";   // empty until the phone sends "join"

        PhoneSocket(WsContext socket) {
            this.socket = socket;
        }

        @Override
        public void send(String json) {
            try {
                socket.send(json);
            } catch (RuntimeException e) {
                // It just disconnected. The message is still in the Mailbox, so nothing is lost.
                System.out.println("Couldn't send to " + name);
            }
        }

        @Override
        public void closeReplaced() {
            close(REPLACED, "This name joined from somewhere else");
        }

        @Override
        public void closeSilent() {
            close(SILENT, "No answer");
        }

        private void close(int code, String reason) {
            try {
                socket.closeSession(code, reason);
            } catch (RuntimeException e) {
                // Already closed, which is what we wanted
            }
        }
    }

    private final ChatServer server;

    /** connection id -> phone. Concurrent, because many phones use it at the same time. */
    private final Map<String, PhoneSocket> sockets = new ConcurrentHashMap<>();

    public ChatSocket(ChatServer server) {
        this.server = server;
    }

    /** A phone opened a connection. We don't know its name yet. */
    public void onConnect(WsConnectContext socket) {
        sockets.put(socket.sessionId(), new PhoneSocket(socket));
        // Ask "are you there?" every 2 seconds. Browsers answer by themselves (a "pong").
        socket.enableAutomaticPings(2, TimeUnit.SECONDS);
    }

    /** A phone sent us some JSON. */
    public void onMessage(WsMessageContext socket) {
        PhoneSocket phone = sockets.get(socket.sessionId());
        if (phone == null) {
            return;
        }
        server.heardFrom(phone.name);

        String text = socket.message();
        JsonNode message = Messages.read(text);
        if (message != null && Messages.get(message, "type").equals("join")) {
            join(phone, Messages.get(message, "from"));
        } else {
            server.receive(text);
        }
    }

    /** The phone answered our ping, so it's still there. */
    public void onPong(WsPongContext socket) {
        PhoneSocket phone = sockets.get(socket.sessionId());
        if (phone != null) {
            server.heardFrom(phone.name);
        }
    }

    /** The connection closed. */
    public void onClose(WsCloseContext socket) {
        PhoneSocket phone = sockets.remove(socket.sessionId());
        if (phone != null) {
            server.leave(phone.name, phone);
        }
    }

    private void join(PhoneSocket phone, String name) {
        // "server" is taken: it's the name we use in our own acks
        if (name.isBlank() || name.equals("server")) {
            System.out.println("Join with a bad name, so we ignore it");
            return;
        }
        if (!phone.name.equals(name)) {
            server.leave(phone.name, phone);   // in case it joined with another name before
        }
        phone.name = name;
        server.join(name, phone);
    }
}

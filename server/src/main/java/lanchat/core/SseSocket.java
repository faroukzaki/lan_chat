package lanchat.core;

import io.javalin.http.Context;
import io.javalin.http.sse.SseClient;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Protocol 2: HTTP + SSE.
 * The phone listens on GET /events/{name} (a stream the server pushes into)
 * and sends with POST /send/{name}. It also posts a heartbeat to /ping/{name}.
 * Like ChatSocket, this only translates; ChatServer does the real work.
 */
public class SseSocket {

    /** One phone connected over SSE. */
    private static class PhoneSse implements Connection {
        final SseClient client;
        final String name;

        PhoneSse(SseClient client, String name) {
            this.client = client;
            this.name = name;
        }

        @Override
        public void send(String json) {
            try {
                client.sendEvent("msg", json);
            } catch (RuntimeException e) {
                // Disconnected. The message stays in the Mailbox, so nothing is lost.
                System.out.println("Couldn't send (SSE) to " + name);
            }
        }

        @Override
        public void closeReplaced() {
            try {
                // SSE has no close codes, so we tell the page to stop reconnecting.
                client.sendEvent("replaced", "same name joined elsewhere");
                client.close();
            } catch (RuntimeException e) {
                // Already closed, which is what we wanted
            }
        }

        @Override
        public void closeSilent() {
            try {
                client.close(); // the browser will reconnect by itself
            } catch (RuntimeException e) {
                // Already closed
            }
        }
    }

    private final ChatServer server;
    private final AtomicInteger active = new AtomicInteger();

    public SseSocket(ChatServer server) {
        this.server = server;
    }

    /** A phone opened GET /events/{name}. Opening the stream IS the join. */
    public void onConnect(SseClient client) {
        String name = client.ctx().pathParam("name");
        if (name.isBlank() || name.equals("server")) {
            System.out.println("SSE join with a bad name, so we ignore it");
            client.close();
            return;
        }
        client.keepAlive(); // don't close when this method ends
        PhoneSse phone = new PhoneSse(client, name);
        active.incrementAndGet();
        client.onClose(() -> {
            active.decrementAndGet();
            server.leave(name, phone);
        });
        server.join(name, phone);
    }

    /** How many phones are connected over SSE right now. */
    public int activeCount() {
        return active.get();
    }

    /** POST /send/{name}: the body is the same JSON as over WebSocket. */
    public void onSend(Context ctx) {
        server.heardFrom(ctx.pathParam("name"));
        server.receive(ctx.body());
        ctx.status(202);
    }

    /** POST /ping/{name}: "I'm still here" (the SSE version of a pong). */
    public void onPing(Context ctx) {
        server.heardFrom(ctx.pathParam("name"));
        ctx.status(204);
    }
}
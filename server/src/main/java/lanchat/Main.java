package lanchat;

import io.javalin.Javalin;
import io.javalin.http.staticfiles.Location;
import lanchat.core.ChatServer;
import lanchat.core.ChatSocket;
import lanchat.core.SseSocket;
import lanchat.groups.GroupStore;
import lanchat.core.Stats;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.util.Collections;

/** Starts the server. Run this file. */
public class Main {

    static final int PORT = 8080;

    public static void main(String[] args) throws SocketException {
        ChatServer server = new ChatServer();
        ChatSocket chat = new ChatSocket(server);
        SseSocket sse = new SseSocket(server);
        Stats stats = new Stats(server, sse);
        new GroupStore(server); // Ali's groups: plugs in with server.addType / addJoinStep
        server.start();

        Javalin.create(config -> {
            // Give phones the web pages in src/main/resources/public
            config.staticFiles.add("/public", Location.CLASSPATH);

            // Phones open a WebSocket at /chat.
            // Here we tell Javalin which of our methods to run, and when.
            config.routes.ws("/chat", ws -> {
                ws.onConnect(chat::onConnect);
                ws.onMessage(chat::onMessage);
                ws.onPong(chat::onPong);
                ws.onClose(chat::onClose);
            });
            
        config.routes.sse("/events/{name}", sse::onConnect);
        config.routes.post("/send/{name}", sse::onSend);
        config.routes.post("/ping/{name}", sse::onPing);
        config.routes.get("/stats", ctx -> ctx.contentType("application/json").result(stats.json()));
        }).start(PORT);

        printAddresses();
    }

    /** Print the addresses that phones on the same Wi-Fi can try. */
    private static void printAddresses() throws SocketException {
        System.out.println();
        System.out.println("Server is running!");
        System.out.println("On this laptop: http://localhost:" + PORT + "/test.html");
        for (NetworkInterface network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
            if (!network.isUp() || network.isLoopback()) {
                continue;
            }
            for (InetAddress address : Collections.list(network.getInetAddresses())) {
                if (address instanceof Inet4Address && address.isSiteLocalAddress()) {
                    System.out.println("On a phone:     http://" + address.getHostAddress() + ":" + PORT
                            + "/test.html   (" + network.getDisplayName() + ")");
                }
            }
        }
        System.out.println();
    }
}

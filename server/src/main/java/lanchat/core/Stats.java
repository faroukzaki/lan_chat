package lanchat.core;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * Live numbers for the stats page (GET /stats).
 * It only reads what ChatServer already counts, and works out "per second" once a second.
 */
public class Stats {

    private static final ObjectMapper JSON = new ObjectMapper();

    private final ChatServer server;
    private final SseSocket sse;
    private final long startedAt = System.currentTimeMillis();

    private long lastMessages = 0;
    private long lastBytes = 0;
    private volatile long messagesPerSecond = 0;
    private volatile long bytesPerSecond = 0;

    public Stats(ChatServer server, SseSocket sse) {
        this.server = server;
        this.sse = sse;

        ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(task -> {
            Thread thread = new Thread(task, "stats-sampler");
            thread.setDaemon(true);
            return thread;
        });
        timer.scheduleAtFixedRate(() -> {
            try {
                sample();
            } catch (RuntimeException e) {
                System.out.println("Problem while sampling stats: " + e);
            }
        }, 1, 1, TimeUnit.SECONDS);
    }

    /** Runs every second: how many messages and bytes came in since the last second. */
    private void sample() {
        long messages = server.messageCount();
        long bytes = server.byteCount();
        messagesPerSecond = messages - lastMessages;
        bytesPerSecond = bytes - lastBytes;
        lastMessages = messages;
        lastBytes = bytes;
    }

    /** The numbers as JSON text, for the stats page. */
    public String json() {
        List<String> names = server.onlineNames();
        int sseCount = Math.min(sse.activeCount(), names.size());

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("online", names.size());
        data.put("websocket", names.size() - sseCount);
        data.put("sse", sseCount);
        data.put("names", names);
        data.put("messagesPerSecond", messagesPerSecond);
        data.put("bytesPerSecond", bytesPerSecond);
        data.put("totalMessages", server.messageCount());
        data.put("totalBytes", server.byteCount());
        data.put("uptimeSeconds", (System.currentTimeMillis() - startedAt) / 1000);
        try {
            return JSON.writeValueAsString(data);
        } catch (JsonProcessingException e) {
            return "{}";
        }
    }
}
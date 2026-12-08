package lanchat.core;

/**
 * One connected phone, whichever protocol it uses.
 * ChatServer only knows this, so it works the same for WebSocket and for HTTP + SSE.
 */
public interface Connection {

    /** Send JSON text to the phone. It must not wait, or it would hold up everyone else. */
    void send(String json);

    /** Close the connection because the same name joined from somewhere else. */
    void closeReplaced();

    /** Close the connection because the phone stopped answering. */
    void closeSilent();
}

import { useEffect, useState, useSyncExternalStore } from 'react';
import { ChatClient } from './ChatClient.js';

/** Starts a ChatClient for this name and re-renders whenever its state changes. */
export function useChat(me, protocol) {
  const [client, setClient] = useState(null);

  useEffect(() => {
    if (!me) return undefined;
    const c = new ChatClient(me, { protocol });
    c.start();
    setClient(c);
    return () => c.stop();
  }, [me, protocol]);

  const state = useSyncExternalStore(
    (fn) => (client ? client.subscribe(fn) : () => {}),
    () => client?.state ?? null,
  );
  return [client, state];
}

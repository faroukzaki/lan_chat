import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Zaki's Java server runs on port 8080.
// While we develop, Vite serves the page on 5173 and passes /chat on to the server,
// so the page always talks to the same address it was opened from.
const SERVER = process.env.LANCHAT_SERVER ?? 'http://localhost:8080';

export default defineConfig({
  plugins: [react()],
  server: {
    host: true, // so phones on the same Wi-Fi can open it
    port: 5173,
    proxy: {
      '/chat': { target: SERVER, ws: true },
      '/events': { target: SERVER },
      '/send': { target: SERVER },
      '/ping': { target: SERVER },
    },
  },
});

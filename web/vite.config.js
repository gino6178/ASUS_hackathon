import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In development, /gw is the agent gateway as in production (Caddy), so the account cookie stays same-origin:
// VITE_AGENT_URL=/gw npm run dev (GATEWAY overrides the target, default http://127.0.0.1:8787).
export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/gw": { target: process.env.GATEWAY || "http://127.0.0.1:8787", rewrite: (p) => p.replace(/^\/gw/, "") } } },
});

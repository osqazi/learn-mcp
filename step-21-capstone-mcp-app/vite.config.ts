import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// cf builds the Worker with Cloudflare's Vite plugin (not Wrangler's bundler).
export default defineConfig({
  plugins: [cloudflare()],
});

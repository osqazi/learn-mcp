import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";

const projectRoot = __dirname;
const widgetsDir = path.resolve(projectRoot, "widgets");
const only = process.env.WIDGET;

const entries: Record<string, string> = {};
if (only) {
  const full = path.join(widgetsDir, only);
  const html = path.join(full, "index.html");
  statSync(html);
  entries[only] = html;
} else {
  for (const name of readdirSync(widgetsDir)) {
    const full = path.join(widgetsDir, name);
    if (!statSync(full).isDirectory()) continue;
    const html = path.join(full, "index.html");
    try {
      statSync(html);
      entries[name] = html;
    } catch {
      // Skip folders without an index.html.
    }
  }
}

const outDir = only
  ? path.resolve(projectRoot, "dist-widgets", only)
  : path.resolve(projectRoot, "dist-widgets");

export default defineConfig({
  root: widgetsDir,
  plugins: [react(), viteSingleFile()],
  build: {
    outDir,
    emptyOutDir: true,
    rollupOptions: { input: entries },
  },
});
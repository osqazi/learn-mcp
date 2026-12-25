const { execSync } = require("node:child_process");
const { readdirSync, statSync } = require("node:fs");
const path = require("node:path");

const root = process.cwd();
const widgetsDir = path.resolve(root, "widgets");
for (const name of readdirSync(widgetsDir)) {
  const full = path.join(widgetsDir, name);
  if (!statSync(full).isDirectory()) continue;
  try {
    statSync(path.join(full, "index.html"));
  } catch {
    continue;
  }
  console.log(`Building widget: ${name}`);
  execSync(`npx vite build --config vite.widgets.config.ts`, {
    stdio: "inherit",
    env: { ...process.env, WIDGET: name },
    cwd: root,
  });
}
console.log("All widgets built.");
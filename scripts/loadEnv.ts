import fs from "node:fs";
import path from "node:path";

/** Minimal .env.local loader for scripts (Next.js loads it itself for the app). Never prints values. */
export function loadEnvLocal(root = process.cwd()): void {
  for (const name of [".env.local", ".env"]) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!m || !m[1]) continue;
      const val = (m[2] ?? "").replace(/^["']|["']$/g, "");
      if (process.env[m[1]] === undefined) process.env[m[1]] = val;
    }
  }
}

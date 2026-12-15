/**
 * Phase 1 smoke: hit the running dev server and assert the village snapshot is real and safe.
 * Usage: pnpm dev & ; pnpm tsx scripts/smoke.ts [baseUrl]
 */
import { loadEnvLocal } from "./loadEnv";

loadEnvLocal();
const BASE = process.argv[2] ?? "http://localhost:3000";
const key = process.env.COINGECKO_API_KEY ?? "";
const fails: string[] = [];
const check = (ok: boolean, msg: string) => { if (!ok) fails.push(msg); else console.log(`ok   ${msg}`); };

async function get(path: string): Promise<{ text: string; json: unknown }> {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(BASE + path);
      const text = await r.text();
      if (r.ok) return { text, json: JSON.parse(text) };
    } catch { /* server warming up */ }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`no 200 from ${path}`);
}

type Tok = { address?: string; symbol?: string; liquidityUsd?: unknown; ageHours?: unknown; pool?: { createdAt?: unknown }; info?: { categories?: Array<{ id: string }> } | null };

async function main() {
  const { text, json } = await get("/api/village");
  const snap = json as { tokens: Tok[]; budget: { peakRpm: number; limitRpm: number } };
  check(snap.tokens.length >= 60, `>= 60 tokens (got ${snap.tokens.length})`);
  const bad = snap.tokens.filter((t) =>
    typeof t.address !== "string" || !t.address ||
    typeof t.symbol !== "string" ||
    !(t.liquidityUsd === null || typeof t.liquidityUsd === "number") ||
    !("ageHours" in t) || !(t.ageHours === null || typeof t.ageHours === "number") ||
    !(t.pool && "createdAt" in t.pool));
  check(bad.length === 0, `every token has address, symbol, liquidity (number|null), pool age (${bad.length} bad)`);
  const cats = new Set(snap.tokens.flatMap((t) => t.info?.categories?.map((c) => c.id) ?? []));
  check(cats.size >= 4, `>= 4 distinct categories (got ${cats.size})`);
  check(key.length > 8 && !text.includes(key), "response never contains the API key");
  const { text: t2 } = await get("/api/almanac");
  check(!t2.includes(key), "almanac response never contains the API key");
  // second read after a refresh window to observe the limiter over the run
  await new Promise((r) => setTimeout(r, 50_000));
  const { json: j3, text: t3 } = await get("/api/village");
  check(!t3.includes(key), "refreshed response never contains the API key");
  const b = (j3 as typeof snap).budget;
  check(b.peakRpm <= 300 && b.limitRpm <= 300, `limiter peak rpm ${b.peakRpm} <= 300 (limit ${b.limitRpm})`);
  if (fails.length) { for (const f of fails) console.log(`FAIL ${f}`); process.exit(1); }
  console.log("smoke passed");
}
main().catch((e: unknown) => { console.error((e as Error).message); process.exit(1); });

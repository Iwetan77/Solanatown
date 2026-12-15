/**
 * Print the computed village layout as JSON. Uses the live /api/village if a dev server is running,
 * otherwise builds tokens from the probed fixtures (real API payloads).
 */
import fs from "node:fs";
import path from "node:path";
import { PoolList } from "../src/server/schemas";
import { poolToSnap } from "../src/server/transform";
import { buildModel } from "../src/sim/model";
import { computeLayout } from "../src/sim/layout";
import type { TokenSnap } from "../src/shared/types";

async function live(): Promise<TokenSnap[] | null> {
  try {
    const r = await fetch(process.env.VILLAGE_URL ?? "http://localhost:3000/api/village", { signal: AbortSignal.timeout(60_000) });
    if (!r.ok) return null;
    return ((await r.json()) as { tokens: TokenSnap[] }).tokens;
  } catch { return null; }
}

function fromFixtures(): TokenSnap[] {
  const out = new Map<string, TokenSnap>();
  for (const f of ["trending_pools", "new_pools", "top_pools", "megafilter", "search_pools", "category_pools"]) {
    const list = PoolList.parse(JSON.parse(fs.readFileSync(path.join("fixtures", `${f}.json`), "utf8")));
    const meta = new Map<string, { symbol: string; name: string; image: string | null }>();
    for (const i of list.included ?? []) if (i.type === "token") { const a = i.attributes as { address: string; symbol: string; name: string; image_url: string | null }; meta.set(a.address, { symbol: a.symbol, name: a.name, image: a.image_url }); }
    for (const p of list.data) { const s = poolToSnap(p, meta, f, Date.now()); if (s && !out.has(s.address)) out.set(s.address, s); }
  }
  return [...out.values()];
}

const tokens = (await live()) ?? fromFixtures();
const m = buildModel(tokens);
const L = computeLayout(m.buildings, m.districts);
process.stdout.write(JSON.stringify({ source: tokens.length ? "ok" : "empty", districts: m.districts, buildings: L.buildings, layoutDistricts: L.districts.map((d) => ({ id: d.id, share: d.share, a0: d.a0, a1: d.a1 })) }));

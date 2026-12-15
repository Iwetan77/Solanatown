import "server-only";
import { after } from "next/server";
import {observeTown} from "@/almanac/facts";
import { cg, CgError } from "./coingecko";
import { NETWORK } from "./cgConfig";
import { recorder } from "./recorder";
import { num, PoolOne, PoolList, TokenInfo, TradeList } from "./schemas";
import { infoToLite, poolToSnap } from "./transform";
import type { TokenInfoLite, TokenSnap, TradeLite, VillageSnapshot } from "@/shared/types";

/**
 * Builds the village snapshot on demand: a request that finds it older than REFRESH_MS gets the
 * current one at once and a rebuild runs after the response (no timer, so it works serverless).
 * Budget per refresh (≈ 45s):
 *   pool lists      ≤ 29 calls (trending×4, new×6, top×6, megafilter×13), TTL 40s
 *   token info      ≤ INFO_PER_REFRESH calls, TTL 30 min (fills progressively)
 *   trades          ≤ TRADES_PER_REFRESH calls, TTL 90s
 * Steady state ≈ 29 + 25 + 24 = 78 calls plus up to 10 cohort checks / 45s ≈ 118 rpm, well under the 300 rpm cap.
 */
export const REFRESH_MS = 45_000;
const LIST_TTL = 40_000;
const INFO_TTL = 30 * 60_000;
const TRADES_TTL = 90_000;
const INFO_PER_REFRESH = 25;
const INFO_FIRST_BUILD = 90;
const TRADES_PER_REFRESH = 24;
/** of those, the busiest pools every time; the rest rotate through the town so walkers spread out */
const TRADES_BUSIEST = 12;
/** trades kept per pool in the snapshot (walkers use each wallet's latest trade only) */
const TRADES_KEPT = 64;
/** sampled trades stay on the map this long after their pool was last fetched */
const TRADES_KEEP_MS = 10 * 60_000;

const MAX_TOKENS = 300;
const N = NETWORK;

export const ATTRIBUTION = {
  text: "On-chain data provided by GeckoTerminal · Powered by CoinGecko API",
  url: "https://www.geckoterminal.com/?utm_source=solanatown&utm_medium=referral",
};

const pages = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const LISTS: Array<{ src: string; path: string }> = [
  ...pages(4).map((p) => ({ src: "trending", path: `/onchain/networks/${N}/trending_pools?include=base_token,dex&page=${p}` })),
  ...pages(6).map((p) => ({ src: "new", path: `/onchain/networks/${N}/new_pools?include=base_token,dex&page=${p}` })),
  ...pages(6).map((p) => ({ src: "top", path: `/onchain/networks/${N}/pools?include=base_token,dex&page=${p}` })),
  ...pages(4).map((p) => ({ src: "longtail", path: `/onchain/pools/megafilter?networks=${N}&sort=h6_trending&reserve_in_usd_min=5000&include=base_token,dex&page=${p}` })),
  ...pages(4).map((p) => ({ src: "frontier", path: `/onchain/pools/megafilter?networks=${N}&sort=h1_trending&pool_created_hour_max=24&reserve_in_usd_min=2000&include=base_token,dex&page=${p}` })),
  ...pages(5).map((p) => ({ src: "established", path: `/onchain/pools/megafilter?networks=${N}&sort=h24_volume_usd_desc&reserve_in_usd_min=50000&pool_created_hour_min=168&include=base_token,dex&page=${p}` })),
];

type State = {
  snap: VillageSnapshot | null;
  building: Promise<VillageSnapshot> | null;
  seeding?: Promise<void>;
  infoCache: Map<string, TokenInfoLite>;
  tradeStore: Map<string, { at: number; list: TradeLite[] }>;
  tradeCursor: number;
};
const g = globalThis as unknown as { __village?: State };
const state: State = (g.__village ??= { snap: null, building: null, infoCache: new Map(), tradeStore: new Map(), tradeCursor: 0 });
const { infoCache, tradeStore } = state;

async function counted<T>(p: () => Promise<T>): Promise<T | null> {
  try {
    return await p();
  } catch (e) {
    const msg = e instanceof CgError ? `HTTP ${e.status}` : "request failed";
    console.warn(`[snapshot] ${msg}`);
    return null;
  }
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]!); }
  }));
  return out;
}

async function build(first: boolean): Promise<VillageSnapshot> {
  const now = Date.now();
  const callsBefore = cg().bucket.total;
  const lists = await pool(LISTS, 6, (l) => counted(() => cg().get(l.path, PoolList, LIST_TTL)).then((r) => ({ src: l.src, r })));

  const meta = new Map<string, { symbol: string; name: string; image: string | null }>();
  for (const { r } of lists) for (const inc of r?.included ?? []) {
    if (inc.type !== "token") continue;
    const at = inc.attributes as { address: string; symbol: string; name: string; image_url: string | null };
    meta.set(at.address, { symbol: at.symbol, name: at.name, image: at.image_url });
  }

  // one building per token: keep its deepest pool; merge source tags
  const seenPools=new Map<string,TokenSnap>();
  const byToken = new Map<string, TokenSnap>();
  for (const { src, r } of lists) for (const p of r?.data ?? []) {
    const s = poolToSnap(p, meta, src, now, N);
    if (!s) continue;
    seenPools.set(s.pool.address,s);
    const prev = byToken.get(s.address);
    if (!prev) { byToken.set(s.address, s); continue; }
    const srcs = [...new Set([...prev.sources, src])];
    if ((s.liquidityUsd ?? -1) > (prev.liquidityUsd ?? -1)) byToken.set(s.address, { ...s, sources: srcs });
    else prev.sources = srcs;
  }
  let tokens = [...byToken.values()]
    .sort((a, b) => (b.volume.h24 ?? 0) - (a.volume.h24 ?? 0))
    .slice(0, MAX_TOKENS);

  // token info (districts, holders concentration, security flags): fill progressively
  const fetched = (t: TokenSnap) => Date.parse(infoCache.get(t.address)?.fetchedAt ?? "") || 0;
  for (const [id, info] of infoCache) if (now - Date.parse(info.fetchedAt) > 2 * 86_400_000) infoCache.delete(id);
  const missing = tokens.filter(t => now - fetched(t) >= INFO_TTL)
    .sort((a,b) => fetched(a) - fetched(b)).slice(0, first ? INFO_FIRST_BUILD : INFO_PER_REFRESH);
  await pool(missing, 8, async (t) => {
    const r = await counted(() => cg().get(`/onchain/networks/${N}/tokens/${t.address}/info`, TokenInfo, INFO_TTL));
    if (r) infoCache.set(t.address, infoToLite(r));
  });

  // trades for the most active buildings → villagers (real wallets only)
  const byActivity = [...tokens].sort((a, b) => (b.volume.h1 ?? 0) - (a.volume.h1 ?? 0));
  const rest = byActivity.slice(TRADES_BUSIEST).filter((t) => (t.volume.h1 ?? 0) > 0);
  const turn = TRADES_PER_REFRESH - TRADES_BUSIEST;
  const rotating = rest.length ? Array.from({ length: Math.min(turn, rest.length) }, (_, i) => rest[(state.tradeCursor + i) % rest.length]!) : [];
  state.tradeCursor = rest.length ? (state.tradeCursor + turn) % rest.length : 0;
  const active = [...byActivity.slice(0, TRADES_BUSIEST), ...rotating];
  await pool(active, 5, async (t) => {
    const r = await counted(() => cg().get(`/onchain/networks/${N}/pools/${t.pool.address}/trades`, TradeList, TRADES_TTL));
    if (r) tradeStore.set(t.address, { at: Date.now(), list: r.data.slice(0, TRADES_KEPT).map((d) => ({
      wallet: d.attributes.tx_from_address, kind: d.attributes.kind, usd: num(d.attributes.volume_in_usd),
      ts: d.attributes.block_timestamp, anomalous: d.attributes.is_anomalous ?? false,
    })) });
  });

  const rec = await recorder();
  tokens=tokens.map(t=>({...t,info:infoCache.get(t.address)??null}));
  rec.observe(tokens, now);
  rec.updateCohort([...seenPools.values()],now);
  // Rotate through absent pools, including failed lookups, without starving later launches.
  const due=rec.dueOutsideSnapshot(new Set(seenPools.keys()),now);
  const offset=Number(rec.meta("due_cursor")??0)%Math.max(1,due.length);
  const batch=[...due.slice(offset),...due.slice(0,offset)].slice(0,10);
  rec.setMeta("due_cursor",String(offset+batch.length));
  await pool(batch,3,async member=>{
    const result=await counted(()=>cg().get(`/onchain/networks/${N}/pools/${member.pool}?include=base_token,dex`,PoolOne,40000));
    if(result) rec.evaluateMember(member,num(result.data.attributes.reserve_in_usd),Date.now());
  });
  const hist = rec.history(tokens.map((t) => t.address));
  tokens = tokens.map((t) => ({ ...t, history: hist.get(t.address) ?? null }));

  const trades: Record<string, TradeLite[]> = {};
  for (const [address, kept] of tradeStore) if (now - kept.at > TRADES_KEEP_MS) tradeStore.delete(address);
  for (const t of tokens) { const tr = tradeStore.get(t.address); if (tr) trades[t.address] = tr.list; }

  const snapshot:VillageSnapshot = {
    generatedAt: new Date(now).toISOString(),
    network: "solana",
    tokens,
    trades,
    tracking: rec.tracking(),
    budget: { callsThisRefresh: cg().bucket.total - callsBefore, peakRpm: cg().bucket.peakPerMinute, limitRpm: cg().bucket.rpm, total: cg().bucket.total },
    coverage: { tokensWithInfo: tokens.filter((t) => t.info).length, tokensTotal: tokens.length },
    attribution: ATTRIBUTION,
  };
  if(tokens.length) {
    rec.comparison(observeTown(snapshot));
    rec.keepSnapshot(snapshot, infoCache);
    await rec.maybeFlush();
  }
  return snapshot;
}

function refresh(first = false): Promise<VillageSnapshot> {
  if (state.building) return state.building;
  state.building = build(first)
    .then((s) => { if (s.tokens.length) state.snap = s; return state.snap ?? s; })
    .finally(() => { state.building = null; });
  return state.building;
}

/** After a cold start: pick up the stored snapshot, its walkers' trades and loaded token metadata. */
async function seed(): Promise<void> {
  const rec = await recorder();
  for (const [address, info] of rec.storedInfo()) if (!infoCache.has(address)) infoCache.set(address, info);
  const stored = rec.storedSnapshot();
  if (!state.snap && stored?.tokens.length) {
    state.snap = stored;
    const at = Date.parse(stored.generatedAt);
    for (const [address, list] of Object.entries(stored.trades)) if (!tradeStore.has(address)) tradeStore.set(address, { at, list });
  }
}

/** Run work after the response is sent (Vercel keeps the function alive for it); outside a request, just start it. */
function background(work: Promise<unknown>): void {
  const quiet = work.catch(() => console.warn("[snapshot] refresh failed"));
  try { after(() => quiet); } catch { void quiet; }
}

/** Latest snapshot. The very first one is built while the caller waits; after that a stale one is
 *  returned at once and rebuilt in the background. */
export async function getSnapshot(): Promise<VillageSnapshot> {
  await (state.seeding ??= seed());
  if (!state.snap) return refresh(true);
  const age = Date.now() - Date.parse(state.snap.generatedAt);
  // Do not treat an old checkpoint as a fresh trade feed after an extended idle period.
  if (age > TRADES_KEEP_MS) return refresh();
  if (age > REFRESH_MS) background(refresh());
  return state.snap;
}

export function limiterStats() {
  const b = cg().bucket;
  return { peakRpm: b.peakPerMinute, total: b.total, limitRpm: b.rpm, pending: b.pending, retries429: cg().retries429 };
}

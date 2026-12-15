import "server-only";
import {observeTown} from "@/almanac/facts";
import { cg, CgError } from "./coingecko";
import { NETWORK } from "./cgConfig";
import { recorder } from "./recorder";
import { num, PoolOne, PoolList, TokenInfo, TradeList } from "./schemas";
import { infoToLite, poolToSnap } from "./transform";
import type { TokenInfoLite, TokenSnap, TradeLite, VillageSnapshot } from "@/shared/types";

/**
 * Builds the village snapshot every REFRESH_MS in the background.
 * Budget per refresh (≈ 45s):
 *   pool lists      ≤ 23 calls (trending×4, new×4, top×4, megafilter×11), TTL 40s
 *   token info      ≤ INFO_PER_REFRESH calls, TTL 30 min (fills progressively)
 *   trades          ≤ TRADES_PER_REFRESH calls, TTL 90s
 * Worst case ≈ 23 + 25 + 24 = 72 calls plus up to 10 cohort checks / 45s ≈ 110 rpm, well under the 300 rpm cap.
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
const TRADES_KEPT = 40;
/** sampled trades stay on the map this long after their pool was last fetched */
const TRADES_KEEP_MS = 10 * 60_000;
const tradeStore = new Map<string, { at: number; list: TradeLite[] }>();
let tradeCursor = 0;
const MAX_TOKENS = 300;
const N = NETWORK;

export const ATTRIBUTION = {
  text: "On-chain data provided by GeckoTerminal · Powered by CoinGecko API",
  url: "https://www.geckoterminal.com/?utm_source=solanatown&utm_medium=referral",
};

const pages = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const LISTS: Array<{ src: string; path: string }> = [
  ...pages(4).map((p) => ({ src: "trending", path: `/onchain/networks/${N}/trending_pools?include=base_token,dex&page=${p}` })),
  ...pages(4).map((p) => ({ src: "new", path: `/onchain/networks/${N}/new_pools?include=base_token,dex&page=${p}` })),
  ...pages(4).map((p) => ({ src: "top", path: `/onchain/networks/${N}/pools?include=base_token,dex&page=${p}` })),
  ...pages(4).map((p) => ({ src: "longtail", path: `/onchain/pools/megafilter?networks=${N}&sort=h6_trending&reserve_in_usd_min=5000&include=base_token,dex&page=${p}` })),
  ...pages(4).map((p) => ({ src: "frontier", path: `/onchain/pools/megafilter?networks=${N}&sort=h1_trending&pool_created_hour_max=24&reserve_in_usd_min=2000&include=base_token,dex&page=${p}` })),
  ...pages(3).map((p) => ({ src: "established", path: `/onchain/pools/megafilter?networks=${N}&sort=h24_volume_usd_desc&reserve_in_usd_min=50000&pool_created_hour_min=168&include=base_token,dex&page=${p}` })),
];

type State = { snap: VillageSnapshot | null; building: Promise<VillageSnapshot> | null; timer: ReturnType<typeof setInterval> | null; calls: number };
const g = globalThis as unknown as { __village?: State };
const state: State = (g.__village ??= { snap: null, building: null, timer: null, calls: 0 });

const infoCache = new Map<string, TokenInfoLite>();


async function counted<T>(p: () => Promise<T>): Promise<T | null> {
  state.calls++;
  try {
    return await p();
  } catch (e) {
    const msg = e instanceof CgError ? `${e.status} ${e.message}` : (e as Error).message;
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
  const missing = tokens.filter((t) => !infoCache.has(t.address)).slice(0, first ? INFO_FIRST_BUILD : INFO_PER_REFRESH);
  await pool(missing, 8, async (t) => {
    const r = await counted(() => cg().get(`/onchain/networks/${N}/tokens/${t.address}/info`, TokenInfo, INFO_TTL));
    if (r) infoCache.set(t.address, infoToLite(r));
  });

  // trades for the most active buildings → villagers (real wallets only)
  const byActivity = [...tokens].sort((a, b) => (b.volume.h1 ?? 0) - (a.volume.h1 ?? 0));
  const rest = byActivity.slice(TRADES_BUSIEST).filter((t) => (t.volume.h1 ?? 0) > 0);
  const turn = TRADES_PER_REFRESH - TRADES_BUSIEST;
  const rotating = rest.length ? Array.from({ length: Math.min(turn, rest.length) }, (_, i) => rest[(tradeCursor + i) % rest.length]!) : [];
  tradeCursor = rest.length ? (tradeCursor + turn) % rest.length : 0;
  const active = [...byActivity.slice(0, TRADES_BUSIEST), ...rotating];
  await pool(active, 5, async (t) => {
    const r = await counted(() => cg().get(`/onchain/networks/${N}/pools/${t.pool.address}/trades`, TradeList, TRADES_TTL));
    if (r) tradeStore.set(t.address, { at: Date.now(), list: r.data.slice(0, TRADES_KEPT).map((d) => ({
      wallet: d.attributes.tx_from_address, kind: d.attributes.kind, usd: num(d.attributes.volume_in_usd),
      ts: d.attributes.block_timestamp, anomalous: d.attributes.is_anomalous ?? false,
    })) });
  });

  const rec = recorder();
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
  if(tokens.length) rec.comparison(observeTown(snapshot));
  return snapshot;
}

function refresh(first = false): Promise<VillageSnapshot> {
  if (state.building) return state.building;
  state.building = build(first)
    .then((s) => { if (s.tokens.length) state.snap = s; return state.snap ?? s; })
    .finally(() => { state.building = null; });
  return state.building;
}

/** Latest snapshot; the first call builds synchronously, then a background timer keeps it fresh. */
export async function getSnapshot(): Promise<VillageSnapshot> {
  if (!state.timer) {
    state.timer = setInterval(() => { void refresh().catch((e: unknown) => console.warn("[snapshot] refresh failed", (e as Error).message)); }, REFRESH_MS);
    state.timer.unref?.();
  }
  if (state.snap) return state.snap;
  return refresh(true);
}

export function limiterStats() {
  const b = cg().bucket;
  return { peakRpm: b.peakPerMinute, total: b.total, limitRpm: b.rpm, pending: b.pending, retries429: cg().retries429 };
}

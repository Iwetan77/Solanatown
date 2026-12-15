import "server-only";
import { cg, CgError } from "./coingecko";
import { NETWORK } from "./cgConfig";
import { HoldersChart, LiquidityEvents, num, Ohlcv, TokenData, TokenInfo, TopHolders, TradeList } from "./schemas";
import { infoToLite } from "./transform";
import type { TokenInfoLite, TradeLite } from "@/shared/types";

const N = NETWORK;
const TTL = 5 * 60_000;

/** A field we tried to fetch: either the value, or why it's unavailable (shown verbatim as "unknown: …"). */
export type Maybe<T> = { ok: true; value: T } | { ok: false; reason: string };

export type TokenDetail = {
  address: string;
  symbol: string | null;
  name: string | null;
  priceUsd: number | null;
  fdvUsd: number | null;
  mcapUsd: number | null;
  totalLiquidityUsd: number | null;
  volumeH24: number | null;
  pools: Array<{ address: string; name: string; dex: string | null; liquidityUsd: number | null; volumeH24: number | null; createdAt: string | null }>;
  mainPool: string | null;
  info: Maybe<TokenInfoLite>;
  holders: Maybe<{ updatedAt: string | null; list: Array<{ rank: number; address: string; label: string | null; pct: number | null; valueUsd: number | null }> }>;
  holdersChart: Maybe<Array<[string, number]>>;
  ohlcv: Maybe<Array<[number, number, number, number, number, number]>>;
  trades: Maybe<TradeLite[]>;
  liquidityEvents: Maybe<Array<{ ts: string; kind: string; usd: number | null; tx: string; wallet: string }>>;
  fetchedAt: string;
};

async function maybe<T>(f: () => Promise<T>): Promise<Maybe<T>> {
  try {
    return { ok: true, value: await f() };
  } catch (e) {
    if (e instanceof CgError) {
      if (e.code === 10005) return { ok: false, reason: "not available on this API plan" };
      return { ok: false, reason: e.message.includes("not tracked") ? "not tracked by CoinGecko for this DEX" : `API error ${e.status}` };
    }
    return { ok: false, reason: "request failed" };
  }
}

const SOLANA_ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export function isSolanaAddress(a: string): boolean {
  return SOLANA_ADDR.test(a);
}

export async function tokenDetail(address: string, poolHint?: string): Promise<TokenDetail> {
  const c = cg();
  const data = await maybe(() => c.get(`/onchain/networks/${N}/tokens/${address}?include=top_pools`, TokenData, TTL));
  const td = data.ok ? data.value : null;
  const pools = (td?.included ?? []).filter((i) => i.type === "pool").map((p) => ({
    address: p.attributes.address,
    name: p.attributes.name,
    dex: p.relationships?.dex?.data?.id ?? null,
    liquidityUsd: num(p.attributes.reserve_in_usd),
    volumeH24: num(p.attributes.volume_usd?.h24),
    createdAt: typeof p.attributes.pool_created_at === "string" ? p.attributes.pool_created_at : null,
  }));
  const mainPool = poolHint && isSolanaAddress(poolHint) ? poolHint : ([...pools].sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))[0]?.address ?? null);

  const noPool = { ok: false as const, reason: "no pool found for this token" };
  const [info, holders, holdersChart, ohlcv, trades, liquidityEvents] = await Promise.all([
    maybe(() => c.get(`/onchain/networks/${N}/tokens/${address}/info`, TokenInfo, TTL).then(infoToLite)),
    maybe(() => c.get(`/onchain/networks/${N}/tokens/${address}/top_holders?holders=20`, TopHolders, TTL).then((r) => ({
      updatedAt: r.data.attributes.last_updated_at,
      list: r.data.attributes.holders.map((h) => ({ rank: h.rank, address: h.address, label: h.label, pct: num(h.percentage), valueUsd: num(h.value) })),
    }))),
    maybe(() => c.get(`/onchain/networks/${N}/tokens/${address}/holders_chart?days=7`, HoldersChart, TTL).then((r) => r.data.attributes.token_holders_list)),
    mainPool ? maybe(() => c.get(`/onchain/networks/${N}/pools/${mainPool}/ohlcv/hour?aggregate=1&limit=168&currency=usd`, Ohlcv, TTL).then((r) => [...r.data.attributes.ohlcv_list].sort((a, b) => a[0] - b[0]))) : Promise.resolve(noPool),
    mainPool ? maybe(() => c.get(`/onchain/networks/${N}/pools/${mainPool}/trades`, TradeList, 60_000).then((r) => r.data.slice(0, 60).map((d) => ({
      wallet: d.attributes.tx_from_address, kind: d.attributes.kind, usd: num(d.attributes.volume_in_usd), ts: d.attributes.block_timestamp, anomalous: d.attributes.is_anomalous ?? false,
    })))) : Promise.resolve(noPool),
    mainPool ? maybe(() => c.get(`/onchain/networks/${N}/pools/${mainPool}/liquidity_events?per_page=30`, LiquidityEvents, TTL).then((r) => r.data.map((e) => ({
      ts: e.attributes.block_timestamp, kind: e.attributes.kind, usd: num(e.attributes.volume_in_usd), tx: e.attributes.tx_hash, wallet: e.attributes.tx_from_address,
    })))) : Promise.resolve(noPool),
  ]);

  const a = td?.data.attributes;
  return {
    address,
    symbol: a?.symbol ?? null,
    name: a?.name ?? null,
    priceUsd: num(a?.price_usd),
    fdvUsd: num(a?.fdv_usd),
    mcapUsd: num(a?.market_cap_usd),
    totalLiquidityUsd: num(a?.total_reserve_in_usd),
    volumeH24: num(a?.volume_usd.h24),
    pools,
    mainPool,
    info, holders, holdersChart, ohlcv, trades, liquidityEvents,
    fetchedAt: new Date().toISOString(),
  };
}

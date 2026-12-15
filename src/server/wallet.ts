import "server-only";
import { cg, CgError } from "./coingecko";
import { num, TokenData, WalletBalances, WalletPnl } from "./schemas";
import type { TokenLookup, WalletReport } from "@/shared/types";

/** Balances + PnL for one Solana wallet. Every field CoinGecko didn't return stays null. */
export async function walletReport(address: string): Promise<WalletReport> {
  const root = `/onchain/wallets/${address}/`;
  const [b, p] = await Promise.all([
    cg().get(root + "balances?networks=solana", WalletBalances, 60_000).catch(() => null),
    cg().get(root + "pnl?networks=solana", WalletPnl, 60_000).catch(() => null),
  ]);
  const bal = b?.data.attributes.wallet_address === address ? b.data.attributes : null;
  const pnl = p?.data.attributes.wallet_address === address ? p.data.attributes : null;
  const realized = num(pnl?.total_realized_pnl_usd), unrealized = num(pnl?.total_unrealized_pnl_usd);
  const held = bal?.balances.filter((t) => t.network === "solana" && (num(t.balance) ?? 0) > 0) ?? null;
  const positions = held
    ?.map((t) => ({ address: t.address, symbol: t.symbol, name: t.name, valueUsd: num(t.value_usd) }))
    .sort((x, y) => (y.valueUsd ?? -1) - (x.valueUsd ?? -1)) ?? null;
  const stats = pnl?.token_stats.filter((s) => s.network === "solana")
    .map((s) => ({ address: s.address, symbol: s.symbol, realizedUsd: num(s.realized_pnl_usd) }))
    .filter((s): s is { address: string; symbol: string; realizedUsd: number } => s.realizedUsd !== null) ?? [];
  stats.sort((x, y) => y.realizedUsd - x.realizedUsd);
  return {
    address,
    totalValueUsd: num(bal?.total_value_usd),
    holdings: held?.map((t) => t.address) ?? null,
    positions,
    realizedPnlUsd: realized,
    unrealizedPnlUsd: unrealized,
    pnl: realized === null || unrealized === null ? null : realized + unrealized,
    bestTrades: stats.filter((s) => s.realizedUsd > 0).slice(0, 3),
    worstTrades: stats.filter((s) => s.realizedUsd < 0).reverse().slice(0, 3),
  };
}

/** Token by mint. null when CoinGecko has no Solana token at this address (404). */
export async function tokenLookup(address: string): Promise<TokenLookup | null> {
  try {
    const t = await cg().get(`/onchain/networks/solana/tokens/${address}?include=top_pools`, TokenData, 300_000);
    const a = t.data.attributes;
    const pool = t.data.relationships?.top_pools.data[0]?.id ?? null;
    return {
      address: a.address, name: a.name, symbol: a.symbol,
      priceUsd: num(a.price_usd), fdvUsd: num(a.fdv_usd), marketCapUsd: num(a.market_cap_usd),
      liquidityUsd: num(a.total_reserve_in_usd), volumeH24: num(a.volume_usd.h24),
      topPool: pool ? pool.replace(/^solana_/, "") : null,
    };
  } catch (e) {
    if (e instanceof CgError && (e.status === 404 || e.status === 400)) return null;
    throw e;
  }
}

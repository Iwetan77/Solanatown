/** Pure CoinGecko payload → wire-type transforms (no IO; safe for scripts and tests). */
import { num, type Pool, type TokenInfo } from "./schemas";
import type { TokenInfoLite, TokenSnap, YesNoUnknown } from "@/shared/types";

function yn(v: string | boolean | null | undefined): YesNoUnknown {
  if (v === true || v === "yes") return "yes";
  if (v === false || v === "no") return "no";
  return "unknown";
}

export function tokenAddr(id: string, network = "solana"): string | null {
  return id.startsWith(`${network}_`) ? id.slice(network.length + 1) : null;
}

export function poolToSnap(p: Pool, meta: Map<string, { symbol: string; name: string; image: string | null }>, src: string, now: number, network = "solana"): TokenSnap | null {
  const addr = tokenAddr(p.relationships.base_token.data.id, network);
  if (!addr) return null;
  const m = meta.get(addr);
  const a = p.attributes;
  const created = a.pool_created_at ? Date.parse(a.pool_created_at) : NaN;
  const tx = (w: keyof NonNullable<typeof a.transactions>) => {
    const t = a.transactions?.[w];
    return t ? { buys: t.buys, sells: t.sells } : null;
  };
  const vol = (w: keyof NonNullable<typeof a.volume_usd>) => num(a.volume_usd?.[w]);
  return {
    address: addr,
    symbol: m?.symbol ?? a.name.split(" / ")[0] ?? "?",
    name: m?.name ?? a.name,
    imageUrl: m?.image ?? null,
    pool: { address: a.address, dex: p.relationships.dex?.data?.id ?? null, name: a.name, createdAt: a.pool_created_at },
    liquidityUsd: num(a.reserve_in_usd),
    fdvUsd: num(a.fdv_usd),
    mcapUsd: num(a.market_cap_usd),
    priceUsd: num(a.base_token_price_usd),
    priceChange: {
      m5: num(a.price_change_percentage?.m5), h1: num(a.price_change_percentage?.h1),
      h6: num(a.price_change_percentage?.h6), h24: num(a.price_change_percentage?.h24),
    },
    volume: { m5: vol("m5"), m15: vol("m15"), m30: vol("m30"), h1: vol("h1"), h6: vol("h6"), h24: vol("h24") ?? num(a.h24_volume_usd) },
    txns: { m5: tx("m5"), h1: tx("h1"), h6: tx("h6"), h24: tx("h24") },
    ageHours: Number.isFinite(created) ? Math.max(0, (now - created) / 3_600_000) : null,
    sources: [src],
    info: null,
    history: null,
  };
}

export function infoToLite(i: TokenInfo): TokenInfoLite {
  const a = i.data.attributes;
  const ids = a.gt_category_ids ?? [];
  const names = a.categories ?? [];
  return {
    categories: ids.map((id, k) => ({ id, name: names[k] ?? id })),
    top10Pct: num(a.holders?.distribution_percentage?.top_10),
    holders: a.holders?.count ?? null,
    mintAuthority: yn(a.mint_authority),
    freezeAuthority: yn(a.freeze_authority),
    honeypot: yn(a.is_honeypot),
    gtScore: a.gt_score,
    devHoldingPct: num(a.developer_holding_percentage),
    launchpad: a.launchpad_details ? { completed: a.launchpad_details.completed, graduationPct: a.launchpad_details.graduation_percentage } : null,
    fetchedAt: new Date().toISOString(),
  };
}


/**
 * snapshot → buildings. Pure: no IO, no three.js. Every visual property is derived from a real metric,
 * and the raw metric travels with it (Building.metrics) for tooltips.
 */
import { CRACKS, GHOST, HEAT, HEIGHT, RINGS } from "./config";
import type { TokenSnap } from "@/shared/types";

export type Ring = "center" | "middle" | "frontier" | "ghost";

export type Building = {
  id: string; // token address (stable)
  symbol: string;
  name: string;
  poolAddress: string;
  district: string; // district id
  ring: Ring;
  height: number;
  crackLevel: number | null; // 0..3, null = unknown (no holder data)
  scaffolding: boolean;
  heatRatio: number | null;
  hot: boolean;
  ghost: boolean;
  ghostReason: string | null;
  boarded: boolean; // a security flag is actually raised (never on "unknown")
  securityFlags: string[];
  footprint: number; // radius in world units
  metrics: {
    liquidityUsd: number | null;
    fdvUsd: number | null;
    volumeH1: number | null;
    volumeH24: number | null;
    priceChangeH24: number | null;
    ageHours: number | null;
    top10Pct: number | null;
    holders: number | null;
    buysH1: number | null;
    sellsH1: number | null;
    peakLiqRecorded: number | null;
    dex: string | null;
  };
};

export type District = { id: string; name: string; kind: "narrative" | "launchpad" | "uncategorized" | "other" | "downtown"; volumeH24: number; share: number; count: number };

/** Launchpad categories: a launch venue, not a narrative. Used only when a token has no narrative category. */
export const LAUNCHPAD_IDS = /(^pump-fun$|launchpad|^moonshot|^believe|^boop|^bags|^heaven|^daos-fun|^jupiter-studio)/;

export const UNCATEGORIZED = "uncategorized";
export const OTHER = "other-narratives";
export const GHOST_TOWN = "ghost-town";
/** Majors/large caps live downtown (the center ring), outside the narrative wedges. */
export const DOWNTOWN = "downtown";

/** Primary category for a token: first narrative category, else its launchpad category, else uncategorized/unknown. */
export function primaryCategory(t: TokenSnap): { id: string; name: string; kind: District["kind"] } {
  const cats = t.info?.categories ?? [];
  const narrative = cats.find((c) => !LAUNCHPAD_IDS.test(c.id));
  if (narrative) return { ...narrative, kind: "narrative" };
  const lp = cats.find((c) => LAUNCHPAD_IDS.test(c.id));
  if (lp) return { ...lp, kind: "launchpad" };
  return { id: t.info ? UNCATEGORIZED : "unknown", name: t.info ? "No CoinGecko category" : "Not yet classified", kind: "uncategorized" };
}

/**
 * Heat ratio = last-hour volume ÷ the token's own hourly baseline over the rest of its last 24h
 * (excluding the current hour so a spike doesn't inflate its own baseline). Null when there's no baseline.
 */
export function heatRatio(t: Pick<TokenSnap, "volume" | "ageHours">): number | null {
  const h1 = t.volume.h1, h24 = t.volume.h24;
  if (h1 === null || h24 === null) return null;
  if (t.ageHours === null) return null;
  const span = Math.min(24, t.ageHours);
  const baselineHours = span - 1;
  if (baselineHours < 0.25) return null; // too young to have a baseline
  const baseline = Math.max(0, h24 - h1) / baselineHours;
  if (baseline <= 0) return null;
  return h1 / baseline;
}

export function isHot(ratio: number | null, h1: number | null): boolean {
  return ratio !== null && ratio >= HEAT.hotRatio && (h1 ?? 0) >= HEAT.minH1VolumeUsd;
}

export function ghostStatus(liq: number | null, peak: number | null): { ghost: boolean; reason: string | null } {
  if (liq === null) return { ghost: false, reason: null }; // unknown is not dead
  if (liq > GHOST.maxPlausibleLiquidityUsd) return { ghost: true, reason: `reported liquidity $${fmt(liq)} is more than any real Solana pool holds, so it can't be verified` };
  if (liq < GHOST.liquidityFloorUsd) return { ghost: true, reason: `liquidity $${fmt(liq)} is below the $${fmt(GHOST.liquidityFloorUsd)} floor` };
  // compare the drop fraction directly: peak * (1 - 0.8) is 19999.999… in floating point
  if (peak !== null && peak >= GHOST.minPeakForCollapseUsd && (peak - liq) / peak >= GHOST.collapseFraction - 1e-12) {
    const drop = Math.round((1 - liq / peak) * 100);
    return { ghost: true, reason: `liquidity fell ${drop}% from the $${fmt(peak)} peak we recorded` };
  }
  return { ghost: false, reason: null };
}

export function crackLevel(top10: number | null): number | null {
  if (top10 === null) return null;
  return CRACKS.levels.filter((l) => top10 >= l).length;
}

export function heightFor(liq: number | null): number {
  if (liq === null || liq <= 0) return HEIGHT.min;
  const t = (Math.log10(liq) - HEIGHT.minLog) / (HEIGHT.maxLog - HEIGHT.minLog);
  return HEIGHT.min + Math.max(0, Math.min(1, t)) * (HEIGHT.max - HEIGHT.min);
}

export function ringFor(t: TokenSnap, ghost: boolean): Ring {
  if (ghost) return "ghost";
  const liq = t.liquidityUsd ?? 0;
  // FDV alone can be spoofed by thin pools, so a large cap also needs $1M+ of real liquidity
  if (liq >= RINGS.centerLiquidityUsd || ((t.fdvUsd ?? 0) >= RINGS.centerFdvUsd && liq >= 1_000_000)) return "center";
  if (t.ageHours !== null && t.ageHours < RINGS.frontierAgeHours) return "frontier";
  return "middle";
}

export function securityFlags(t: TokenSnap): string[] {
  const i = t.info;
  if (!i) return [];
  const f: string[] = [];
  if (i.mintAuthority === "yes") f.push("mint authority is still enabled");
  if (i.freezeAuthority === "yes") f.push("freeze authority is still enabled");
  if (i.honeypot === "yes") f.push("flagged as a honeypot");
  return f;
}

export function buildModel(tokens: TokenSnap[], maxDistricts = 7): { buildings: Building[]; districts: District[] } {
  const prim = new Map(tokens.map((t) => [t.address, primaryCategory(t)]));
  const ghostOf = new Map(tokens.map((t) => [t.address, ghostStatus(t.liquidityUsd, t.history?.peakLiq ?? null)]));

  const ringOf = new Map(tokens.map((t) => [t.address, ringFor(t, ghostOf.get(t.address)!.ghost)]));
  // rank long-tail categories (not ghosts, not downtown majors) by sampled Solana 24h volume
  const vol = new Map<string, { name: string; kind: District["kind"]; v: number; n: number }>();
  for (const t of tokens) {
    const ring = ringOf.get(t.address)!;
    if (ring === "ghost" || ring === "center") continue;
    const p = prim.get(t.address)!;
    const e = vol.get(p.id) ?? { name: p.name, kind: p.kind, v: 0, n: 0 };
    e.v += t.volume.h24 ?? 0;
    e.n++;
    vol.set(p.id, e);
  }
  const ranked = [...vol.entries()].filter(([id]) => id !== UNCATEGORIZED && id !== "unknown").sort((a, b) => b[1].v - a[1].v || a[0].localeCompare(b[0]));
  const keep = new Set(ranked.slice(0, maxDistricts).map(([id]) => id));
  const districtOf = (id: string) => (id === UNCATEGORIZED || id === "unknown" ? id : keep.has(id) ? id : OTHER);

  const dmap = new Map<string, District>();
  const total = [...vol.values()].reduce((s, e) => s + e.v, 0);
  for (const [id, e] of vol) {
    const did = districtOf(id);
    const d = dmap.get(did) ?? { id: did, name: did === OTHER ? "Other narratives" : e.name, kind: did === OTHER ? "other" : e.kind, volumeH24: 0, share: 0, count: 0 };
    d.volumeH24 += e.v;
    d.count += e.n;
    dmap.set(did, d);
  }
  for (const d of dmap.values()) d.share = total > 0 ? d.volumeH24 / total : 1 / dmap.size;
  const districts = [...dmap.values()].sort((a, b) => b.volumeH24 - a.volumeH24 || a.id.localeCompare(b.id));
  const downtown = tokens.filter((t) => ringOf.get(t.address) === "center");
  if (downtown.length) districts.unshift({ id: DOWNTOWN, name: "Downtown (majors)", kind: "downtown", volumeH24: downtown.reduce((s, t) => s + (t.volume.h24 ?? 0), 0), share: 0, count: downtown.length });
  const ghostCount = tokens.filter((t) => ghostOf.get(t.address)!.ghost).length;
  if (ghostCount) districts.push({ id: GHOST_TOWN, name: "Ghost Town", kind: "other", volumeH24: 0, share: 0, count: ghostCount });

  const buildings: Building[] = tokens.map((t) => {
    const g = ghostOf.get(t.address)!;
    const ratio = heatRatio(t);
    const flags = securityFlags(t);
    const liq = t.liquidityUsd;
    return {
      id: t.address,
      symbol: t.symbol,
      name: t.name,
      poolAddress: t.pool.address,
      district: g.ghost ? GHOST_TOWN : ringOf.get(t.address) === "center" ? DOWNTOWN : districtOf(prim.get(t.address)!.id),
      ring: ringOf.get(t.address)!,
      height: heightFor(liq),
      crackLevel: crackLevel(t.info?.top10Pct ?? null),
      scaffolding: t.ageHours !== null && t.ageHours < RINGS.frontierAgeHours,
      heatRatio: ratio,
      hot: !g.ghost && isHot(ratio, t.volume.h1),
      ghost: g.ghost,
      ghostReason: g.reason,
      boarded: flags.length > 0,
      securityFlags: flags,
      footprint: footprintFor(liq),
      metrics: {
        liquidityUsd: liq,
        fdvUsd: t.fdvUsd,
        volumeH1: t.volume.h1,
        volumeH24: t.volume.h24,
        priceChangeH24: t.priceChange.h24,
        ageHours: t.ageHours,
        top10Pct: t.info?.top10Pct ?? null,
        holders: t.info?.holders ?? null,
        buysH1: t.txns.h1?.buys ?? null,
        sellsH1: t.txns.h1?.sells ?? null,
        peakLiqRecorded: t.history?.peakLiq ?? null,
        dex: t.pool.dex,
      },
    };
  });
  return { buildings, districts };
}

export function footprintFor(liq: number | null): number {
  if (liq === null || liq <= 0) return 0.7;
  return 0.7 + Math.max(0, Math.min(1, (Math.log10(liq) - 3) / 5)) * 0.9;
}

export function fmt(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  if (a >= 1) return n.toFixed(0);
  return n.toPrecision(2);
}

/** Signed USD for PnL: cents below $1,000 (a $7.25 PnL must not read as $7), compact above. */
export function money(n: number): string {
  const a = Math.abs(n);
  return (n < 0 ? "−$" : "$") + (a < 1000 ? a.toFixed(2) : fmt(a));
}

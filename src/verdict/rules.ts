/**
 * Rule-based risk verdict. Pure. Every deduction is one plain sentence with the real number inline.
 * A rule whose data is missing is skipped and listed under "couldn't check"; nothing is guessed.
 */

export type VerdictInput = {
  symbol: string;
  liquidityUsd: number | null;
  peakLiquidityUsd: number | null; // recorded by our own snapshots
  top10Pct: number | null;
  mintAuthority: "yes" | "no" | "unknown";
  freezeAuthority: "yes" | "no" | "unknown";
  honeypot: "yes" | "no" | "unknown";
  ageHours: number | null;
  devHoldingPct: number | null;
  buysH1: number | null;
  sellsH1: number | null;
  volumeH24: number | null;
  gtScore: number | null;
  /** USD removed by liquidity events in the last 24h; null if not tracked for this DEX */
  liquidityRemovedUsd24h: number | null;
};

export type Reason = { id: string; points: number; text: string };
export type Verdict = { score: number; band: "Sturdy" | "Shaky" | "Risky" | "Condemned"; reasons: Reason[]; passed: Reason[]; unchecked: Array<{ id: string; text: string }> };

export function usd(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  if (a >= 1) return `$${n.toFixed(0)}`;
  return `$${n.toPrecision(2)}`;
}
const pct = (n: number) => `${Number(n.toFixed(2))}%`;
function ageText(h: number): string {
  if (h < 1/60) return "under 1 minute";
  if (h < 1) return `${Math.floor(h * 60)} minutes`;
  if (h < 48) return `${Math.floor(h)} hours`;
  return `${Math.floor(h / 24)} days`;
}

type Rule = (v: VerdictInput) => { status: "deduct"; points: number; text: string } | { status: "pass"; text: string } | { status: "unknown"; text: string };

export const RULES: Record<string, Rule> = {
  liquidity: (v) => {
    if (v.liquidityUsd === null) return { status: "unknown", text: "Liquidity was not reported for this pool." };
    const l = v.liquidityUsd;
    if (l < 10_000) return { status: "deduct", points: 25, text: `Only ${usd(l)} of liquidity backs the main pool, so a small sell moves the price hard.` };
    if (l < 50_000) return { status: "deduct", points: 15, text: `Liquidity is thin at ${usd(l)} in the main pool.` };
    if (l < 250_000) return { status: "deduct", points: 5, text: `Liquidity is modest at ${usd(l)} in the main pool.` };
    return { status: "pass", text: `Main pool holds ${usd(l)} of liquidity.` };
  },
  liquidityCollapse: (v) => {
    if (v.liquidityUsd === null || v.peakLiquidityUsd === null) return { status: "unknown", text: "We have not recorded a liquidity peak for this pool yet." };
    if (v.peakLiquidityUsd < 5_000) return { status: "pass", text: `Recorded peak liquidity was only ${usd(v.peakLiquidityUsd)}, too small to judge a collapse.` };
    const drop = (v.peakLiquidityUsd - v.liquidityUsd) / v.peakLiquidityUsd;
    if (drop >= 0.8) return { status: "deduct", points: 25, text: `Liquidity fell ${pct(drop * 100)} from the ${usd(v.peakLiquidityUsd)} peak we recorded.` };
    if (drop >= 0.4) return { status: "deduct", points: 10, text: `Liquidity is down ${pct(drop * 100)} from the ${usd(v.peakLiquidityUsd)} peak we recorded.` };
    return { status: "pass", text: `Liquidity is within ${pct(Math.max(0, drop) * 100)} of the ${usd(v.peakLiquidityUsd)} peak we recorded.` };
  },
  concentration: (v) => {
    if (v.top10Pct === null) return { status: "unknown", text: "Holder distribution is not available for this token." };
    const t = v.top10Pct;
    if (t >= 70) return { status: "deduct", points: 20, text: `Top 10 wallets hold ${pct(t)} of supply.` };
    if (t >= 50) return { status: "deduct", points: 12, text: `Top 10 wallets hold ${pct(t)} of supply.` };
    if (t >= 30) return { status: "deduct", points: 5, text: `Top 10 wallets hold ${pct(t)} of supply.` };
    return { status: "pass", text: `Top 10 wallets hold ${pct(t)} of supply.` };
  },
  mint: (v) => {
    if (v.mintAuthority === "unknown") return { status: "unknown", text: "Mint authority status is unknown." };
    return v.mintAuthority === "yes"
      ? { status: "deduct", points: 20, text: "Mint authority is still enabled (1 authority), so new supply can be created." }
      : { status: "pass", text: "Mint authority is revoked (0 authorities)." };
  },
  freeze: (v) => {
    if (v.freezeAuthority === "unknown") return { status: "unknown", text: "Freeze authority status is unknown." };
    return v.freezeAuthority === "yes"
      ? { status: "deduct", points: 15, text: "Freeze authority is still enabled (1 authority), so holders' tokens can be frozen." }
      : { status: "pass", text: "Freeze authority is revoked (0 authorities)." };
  },
  honeypot: (v) => {
    if (v.honeypot === "unknown") return { status: "unknown", text: "Honeypot check returned unknown." };
    return v.honeypot === "yes"
      ? { status: "deduct", points: 40, text: "A honeypot warning (1 flag) means buyers may be unable to sell." }
      : { status: "pass", text: "Not flagged as a honeypot (0 flags)." };
  },
  age: (v) => {
    if (v.ageHours === null) return { status: "unknown", text: "Pool creation time is unknown." };
    if (v.ageHours < 24) return { status: "deduct", points: 10, text: `The pool is only ${ageText(v.ageHours)} old.` };
    if (v.ageHours < 24 * 7) return { status: "deduct", points: 4, text: `The pool is ${ageText(v.ageHours)} old, under a week.` };
    return { status: "pass", text: `The pool is ${ageText(v.ageHours)} old.` };
  },
  dev: (v) => {
    if (v.devHoldingPct === null) return { status: "unknown", text: "Developer holdings are not reported for this token." };
    if (v.devHoldingPct >= 10) return { status: "deduct", points: 8, text: `The developer wallet still holds ${pct(v.devHoldingPct)} of supply.` };
    return { status: "pass", text: `The developer wallet holds ${pct(v.devHoldingPct)} of supply.` };
  },
  sellPressure: (v) => {
    if (v.buysH1 === null || v.sellsH1 === null) return { status: "unknown", text: "Last-hour buy/sell counts are not available." };
    const n = v.buysH1 + v.sellsH1;
    if (n < 20) return { status: "pass", text: `Only ${n} trades in the last hour, too few to read pressure.` };
    if (!v.buysH1) return {status:"deduct",points:6,text:`There were ${v.sellsH1} sells and 0 buys in the last hour.`};
    const ratio = v.sellsH1 / v.buysH1;
    if (ratio >= 2) return { status: "deduct", points: 6, text: `Sells outnumber buys ${ratio.toFixed(1)} to 1 in the last hour (${v.sellsH1} vs ${v.buysH1}).` };
    return { status: "pass", text: `${v.buysH1} buys vs ${v.sellsH1} sells in the last hour.` };
  },
  washRatio: (v) => {
    if (v.volumeH24 === null || v.liquidityUsd === null || v.liquidityUsd <= 0) return { status: "unknown", text: "Volume-to-liquidity ratio could not be computed." };
    const r = v.volumeH24 / v.liquidityUsd;
    if (r >= 50) return { status: "deduct", points: 10, text: `24h volume is ${r.toFixed(0)}x the pool's liquidity, which warrants checking for wash trading.` };
    return { status: "pass", text: `24h volume is ${r.toFixed(1)}x the pool's liquidity.` };
  },
  trust: (v) => {
    if (v.gtScore === null) return { status: "unknown", text: "GeckoTerminal trust score is not available." };
    if (v.gtScore < 30) return { status: "deduct", points: 8, text: `GeckoTerminal trust score is ${v.gtScore}/100.` };
    return { status: "pass", text: `GeckoTerminal trust score is ${v.gtScore}/100.` };
  },
  liquidityPulled: (v) => {
    if (v.liquidityRemovedUsd24h === null || v.liquidityUsd === null || v.liquidityUsd <= 0) return { status: "unknown", text: "Removed liquidity as a share of the remaining pool is unknown." };
    if (v.liquidityUsd !== null && v.liquidityUsd > 0 && v.liquidityRemovedUsd24h >= 0.2 * v.liquidityUsd)
      return { status: "deduct", points: 15, text: `${usd(v.liquidityRemovedUsd24h)} in removals appears in the sampled 24h events (${pct((v.liquidityRemovedUsd24h / v.liquidityUsd) * 100)} of what remains).` };
    return { status: "pass", text: `${usd(v.liquidityRemovedUsd24h)} in removals appears in the sampled 24h events.` };
  },
};

export function band(score: number): Verdict["band"] {
  if (score >= 75) return "Sturdy";
  if (score >= 50) return "Shaky";
  if (score >= 25) return "Risky";
  return "Condemned";
}

export function verdict(v: VerdictInput): Verdict {
  const reasons: Reason[] = [], passed: Reason[] = [], unchecked: Verdict["unchecked"] = [];
  for (const [id, rule] of Object.entries(RULES)) {
    const r = rule(v);
    if (r.status === "deduct") reasons.push({ id, points: r.points, text: r.text });
    else if (r.status === "pass") passed.push({ id, points: 0, text: r.text });
    else unchecked.push({ id, text: r.text });
  }
  reasons.sort((a, b) => b.points - a.points);
  const score = Math.max(0, 100 - reasons.reduce((s, r) => s + r.points, 0));
  return { score, band: band(score), reasons, passed, unchecked };
}

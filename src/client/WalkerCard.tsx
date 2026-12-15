"use client";

import { useEffect, useMemo, useState } from "react";
import { fmt, money, type Building } from "@/sim/model";
import type { VillageSnapshot, WalletReport } from "@/shared/types";
import type { Walker } from "./scene";

const ago = (iso: string | undefined) => {
  if (!iso) return "unknown";
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 90) return `${Math.round(s)}s ago`;
  if (s < 5400) return `${Math.round(s / 60)}m ago`;
  return `${(s / 3600).toFixed(1)}h ago`;
};
const usd = (n: number | null | undefined) => (n === null || n === undefined ? "unknown" : "$" + fmt(n));
const signed = (n: number | null | undefined) => (n === null || n === undefined ? "unknown" : (n >= 0 ? "+" : "−") + money(Math.abs(n)).replace(/^\$?/, "$"));

type Live = { state: "loading" } | { state: "busy" } | { state: "error" } | { state: "ok"; r: WalletReport };

/** Everything we know about one walking wallet: its sampled trades across the town plus a live CoinGecko wallet read. */
export function WalkerCard({ walker, snap, buildings, onToken, onClose, onFullReport }: {
  walker: Walker; snap: VillageSnapshot | null; buildings: Building[];
  onToken: (id: string) => void; onClose: () => void; onFullReport: (wallet: string) => void;
}) {
  const you = walker.kind === "you";
  const byId = useMemo(() => new Map(buildings.map((b) => [b.id, b])), [buildings]);
  const trades = useMemo(() => {
    if (!snap) return [];
    const out: Array<{ b: Building; kind: string; usd: number | null; ts: string }> = [];
    for (const [id, list] of Object.entries(snap.trades)) {
      const b = byId.get(id);
      if (!b) continue;
      for (const t of list) if (t.wallet === walker.wallet) out.push({ b, kind: t.kind, usd: t.usd, ts: t.ts });
    }
    return out.sort((a, c) => (a.ts < c.ts ? 1 : -1));
  }, [snap, byId, walker.wallet]);

  const [live, setLive] = useState<Live>({ state: "loading" });
  useEffect(() => {
    if (you) return;
    let off = false;
    fetch(`/api/wallet/${walker.wallet}`).then(async (r) => {
      if (off) return;
      if (r.status === 429) return setLive({ state: "busy" });
      if (!r.ok) return setLive({ state: "error" });
      setLive({ state: "ok", r: (await r.json()) as WalletReport });
    }).catch(() => { if (!off) setLive({ state: "error" }); });
    return () => { off = true; };
  }, [walker.wallet, you]);

  const buys = trades.filter((t) => t.kind === "buy"), sells = trades.filter((t) => t.kind === "sell");
  const sum = (l: typeof trades) => (l.some((t) => t.usd !== null) ? l.reduce((n, t) => n + (t.usd ?? 0), 0) : null);
  const tokens = new Set(trades.map((t) => t.b.id));
  const biggest = Math.max(0, ...trades.map((t) => t.usd ?? 0));
  const tags: Array<[string, string]> = [];
  if (biggest >= 10_000) tags.push(["Whale", `a single sampled trade of $${fmt(biggest)}`]);
  if (trades.some((t) => t.b.ring === "frontier")) tags.push(["Degen", "trades launches under 24 hours old"]);
  if ([...tokens].some((id) => buys.some((t) => t.b.id === id) && sells.some((t) => t.b.id === id))) tags.push(["Flipper", "bought and sold the same token in the sample"]);
  if (tokens.size >= 3) tags.push(["Multi-token", `${tokens.size} tokens in the sample`]);
  if (trades.some((t) => t.b.ghost)) tags.push(["Ghost trader", "traded a token in Ghost Town"]);
  if (live.state === "ok" && live.r.pnl !== null) tags.push(live.r.pnl >= 0 ? ["In profit", "CoinGecko realized + unrealized PnL"] : ["Underwater", "CoinGecko realized + unrealized PnL"]);

  return (
    <aside className="walker-card" data-testid="walker-card">
      <button className="icon-btn" aria-label="Close villager" onClick={onClose}>×</button>
      <h2>{you ? "Your villager" : "Wallet"} <span className="muted num">{walker.wallet.slice(0, 4)}…{walker.wallet.slice(-4)}</span></h2>
      <p className="wc-links">
        <a className="wc-addr" href={"https://solscan.io/account/" + walker.wallet} target="_blank" rel="noreferrer" title="Open on Solscan">{walker.wallet}</a>
        <button className="link" onClick={() => void navigator.clipboard?.writeText(walker.wallet)}>Copy address</button>
      </p>
      {tags.length > 0 && <div className="chips">{tags.map(([t, why]) => <span key={t} className={"chip tag-" + t.toLowerCase().replace(/\s/g, "-")} title={why}>{t}</span>)}</div>}

      {!you && <section className="wc-live">
        {live.state === "loading" && <p className="muted">Reading wallet from CoinGecko…</p>}
        {live.state === "busy" && <p className="muted">Wallet lookups are busy, try again in a few seconds.</p>}
        {live.state === "error" && <p className="muted">Wallet data unknown right now.</p>}
        {live.state === "ok" && <dl className="wc-grid">
          <div><dt>Portfolio</dt><dd className="num">{usd(live.r.totalValueUsd)}</dd></div>
          <div><dt>Total PnL</dt><dd className={"num " + ((live.r.pnl ?? 0) >= 0 ? "pos" : "neg")}>{signed(live.r.pnl)}</dd></div>
          <div><dt>Realized</dt><dd className="num">{signed(live.r.realizedPnlUsd)}</dd></div>
          <div><dt>Unrealized</dt><dd className="num">{signed(live.r.unrealizedPnlUsd)}</dd></div>
        </dl>}
        {live.state === "ok" && live.r.positions && live.r.positions.length > 0 && <p className="wc-hold">
          Top holdings: {live.r.positions.slice(0, 3).map((p) => `${p.symbol} ${usd(p.valueUsd)}`).join(" · ")}
        </p>}
      </section>}

      <section>
        <h3>In town now <span className="muted">· {trades.length} sampled trade{trades.length === 1 ? "" : "s"}</span></h3>
        {trades.length > 0 ? <>
          <dl className="wc-grid">
            <div><dt>Bought</dt><dd className="num pos">{buys.length} · {usd(sum(buys))}</dd></div>
            <div><dt>Sold</dt><dd className="num neg">{sells.length} · {usd(sum(sells))}</dd></div>
          </dl>
          <ul className="wc-trades">
            {trades.slice(0, 5).map((t, i) => <li key={i}>
              <span className={t.kind === "buy" ? "pos" : "neg"}>{t.kind}</span>
              <button className="link" onClick={() => onToken(t.b.id)}>{t.b.symbol}</button>
              <span className="num">{usd(t.usd)}</span>
              <span className="muted num">{ago(t.ts)}</span>
            </li>)}
          </ul>
        </> : <p className="muted">Last sampled trade · {you ? "unknown" : `${walker.kind} ${walker.symbol} · ${usd(walker.usd)} · ${ago(walker.tradeAt)}`}</p>}
      </section>
      {!you && <button className="primary report" onClick={() => onFullReport(walker.wallet)}>Full wallet report</button>}
    </aside>
  );
}

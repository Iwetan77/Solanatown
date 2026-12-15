"use client";

import { fmt, type Building } from "@/sim/model";

const age = (h: number | null) => (h === null ? "age unknown" : h < 1 ? `${Math.max(1, Math.round(h * 60))}m` : `${h.toFixed(1)}h`);
const usd = (n: number | null) => (n === null ? "unknown" : "$" + fmt(n));

/** The Degen Frontier: launches under 24h on the town's edge, ranked by heat against their own pace. */
export function DegenBoard({ buildings, onToken, onClose }: { buildings: Building[]; onToken: (id: string) => void; onClose: () => void }) {
  const fresh = buildings.filter((b) => b.ring === "frontier" && !b.ghost).sort((a, b) =>
    (b.heatRatio ?? -1) - (a.heatRatio ?? -1) || (b.metrics.volumeH1 ?? 0) - (a.metrics.volumeH1 ?? 0));
  const hot = fresh.filter((b) => b.hot).length;
  const risky = fresh.filter((b) => b.boarded || (b.metrics.top10Pct ?? 0) >= 50 || (b.metrics.liquidityUsd ?? 0) < 10_000).length;
  return (
    <aside className="degen-board" data-testid="degen">
      <button className="icon-btn" aria-label="Close Degen Frontier" onClick={onClose}>×</button>
      <h2>Degen Frontier</h2>
      <p className="muted">{fresh.length} launches under 24h on the edge of town · {hot} on fire · {risky} with a red flag. Ranked by last-hour pace against each token&apos;s own baseline.</p>
      <ol>
        {fresh.slice(0, 30).map((b) => {
          const flags: string[] = [];
          if (b.boarded) flags.push(b.securityFlags[0] ?? "security flag");
          if ((b.metrics.top10Pct ?? 0) >= 50) flags.push(`top10 ${b.metrics.top10Pct!.toFixed(0)}%`);
          if (b.metrics.liquidityUsd !== null && b.metrics.liquidityUsd < 10_000) flags.push("thin liquidity");
          return (
            <li key={b.id}>
              <button onClick={() => onToken(b.id)}>
                <span className="dg-top">
                  <b>{b.hot && <em className="dg-hot">HOT</em>}{b.symbol}</b>
                  <span className="num muted">{age(b.metrics.ageHours)}</span>
                  <span className="num dg-heat">{b.heatRatio === null ? "heat ?" : `${b.heatRatio.toFixed(1)}×`}</span>
                </span>
                <span className="dg-row num">liq {usd(b.metrics.liquidityUsd)} · 1h vol {usd(b.metrics.volumeH1)} · {b.metrics.buysH1 ?? "?"} buys / {b.metrics.sellsH1 ?? "?"} sells</span>
                {flags.length > 0 && <span className="dg-flags">{flags.map((f) => <i key={f}>{f}</i>)}</span>}
              </button>
            </li>
          );
        })}
      </ol>
      {!fresh.length && <p className="muted">No launches under 24h in this sample right now.</p>}
    </aside>
  );
}

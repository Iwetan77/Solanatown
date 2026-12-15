"use client";
import { useState } from "react";
import type { District } from "@/sim/model";
import { CRACKS, GHOST, HEAT, RINGS } from "@/sim/config";
import { districtColor } from "./scene";

/** Every visual → the metric behind it. If it isn't here, it isn't drawn. */
export function Legend({ districts }: { districts: District[] }) {
  const [open, setOpen] = useState(false);
  return (
    <aside className={`legend ${open ? "" : "closed"}`} aria-label="How to read the village">
      <button className="legend-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? "Close field guide" : "Field guide"}
      </button>
      {open && (
        <>
          <p>Pick a token house for its Town Hall. Drag to orbit, right-drag to pan and scroll to zoom.</p>
          <ul className="key">
            <li><Swatch kind="height" /><span><b>Roof &amp; style</b> district. The campfire marks Downtown.</span></li>
            <li><Swatch kind="height" /><span><b>Height</b> liquidity of the main pool (log scale)</span></li>
            <li><Swatch kind="crack" /><span><b>Cracks</b> top-10 holders own ≥{CRACKS.levels[0]}% / {CRACKS.levels[1]}% / {CRACKS.levels[2]}% of supply</span></li>
            <li><Swatch kind="board" /><span><b>Boarded door</b> mint or freeze authority still on, or honeypot flag</span></li>
            <li><Swatch kind="scaffold" /><span><b>Scaffolding</b> pool younger than {RINGS.frontierAgeHours}h</span></li>
            <li><Swatch kind="heat" /><span><b>Flame, ring &amp; embers</b> last-hour volume ≥{HEAT.hotRatio}× the token&apos;s own prior hourly rate and ≥${HEAT.minH1VolumeUsd}</span></li>
            <li><Swatch kind="ghost" /><span><b>Ghost Town</b> liquidity under ${GHOST.liquidityFloorUsd.toLocaleString()} or down ≥{GHOST.collapseFraction * 100}% from our recorded peak, or reporting more than ${GHOST.maxPlausibleLiquidityUsd / 1e9}B, which no real pool holds</span></li>
            <li><Swatch kind="buy" /><span><b>Orange shirt</b> a wallet whose last trade was a buy, walking in</span></li>
            <li><Swatch kind="sell" /><span><b>Blue shirt</b> a wallet that sold, walking away. Size = trade size. Skin and hair are decoration</span></li>
            <li><Swatch kind="rings" /><span><b>Rings</b> downtown: majors · middle: established · edge: the Degen Frontier, launched &lt;24h</span></li>
            <li><Swatch kind="height" /><span><b>Gardens &amp; trees</b> empty plots. Scenery, not data</span></li>
          </ul>
          <p>A gold villager tours your reported holdings. A green home roof and gold pouch mark positive total PnL, red means negative and grey means zero or unknown.</p>
          <p>Smoke follows hourly volume. Dust marks ghosts. Wind leans toward the district gaining the most share. Selecting a house draws a crowd for inspection.</p>
          <p><b>Scenery only</b> · Forest, river, lake and hills. Paths mark ring and district boundaries.</p>
          <div className="districts">
            <h3>Districts · share of long-tail 24h volume</h3>
            <ul>
              {districts.filter((d) => d.id !== "ghost-town").map((d, i) => (
                <li key={d.id}>
                  <i style={{ background: districtColor(d.id, i) }} />
                  <span>{d.name}</span>
                  <span className="num">{d.id === "downtown" ? `${d.count}` : `${(d.share * 100).toFixed(1)}%`}</span>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </aside>
  );
}

function Swatch({ kind }: { kind: string }) {
  const c: Record<string, string> = { height: "#e8d6bd", crack: "#1b120e", board: "#c08a4e", scaffold: "#d9b77e", heat: "#ff4a2b", ghost: "#5d6068", buy: "#ffa95a", sell: "#74c7e6", rings: "#b8a98f" };
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className="sw">
      {kind === "height" && <><rect x="2" y="8" width="4" height="7" fill={c.height} /><rect x="9" y="2" width="5" height="13" fill={c.height} /></>}
      {kind === "crack" && <><rect x="2" y="2" width="12" height="13" fill="#e8d6bd" /><path d="M8 2 L6 7 L9 9 L7 15" stroke={c.crack} strokeWidth="1.5" fill="none" /></>}
      {kind === "board" && <><rect x="4" y="5" width="8" height="10" fill="#2a1d18" /><path d="M3 6 L13 13 M13 6 L3 13" stroke={c.board} strokeWidth="2" /></>}
      {kind === "scaffold" && <path d="M3 15 V3 H13 V15 M3 9 H13 M3 3 L13 9 M3 9 L13 15" stroke={c.scaffold} strokeWidth="1.2" fill="none" />}
      {kind === "heat" && <><ellipse cx="8" cy="12" rx="6.5" ry="2.5" stroke={c.heat} strokeWidth="1.6" fill="none" /><circle cx="6" cy="5" r="1.2" fill="#ff9a3a" /><circle cx="10" cy="3" r="0.9" fill="#ff6a2a" /></>}
      {kind === "ghost" && <rect x="3" y="4" width="10" height="11" fill={c.ghost} transform="rotate(-6 8 9)" />}
      {(kind === "buy" || kind === "sell") && <rect x="5.5" y="2" width="5" height="12" rx="2.5" fill={c[kind]} />}
      {kind === "rings" && <><circle cx="8" cy="8" r="2.4" fill={c.rings} /><circle cx="8" cy="8" r="5" stroke={c.rings} fill="none" /><circle cx="8" cy="8" r="7.2" stroke={c.rings} strokeDasharray="2 2" fill="none" /></>}
    </svg>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildModel, fmt, type Building, type District } from "@/sim/model";
import { computeLayout } from "@/sim/layout";
import type { VillageSnapshot } from "@/shared/types";
import { VillageScene } from "./scene";
import { TownHall } from "./TownHall";
import { Legend } from "./Legend";
import { WalletHouse } from "./WalletHouse";

type Hover = { b: Building | null; v: { wallet: string; kind: string; usd: number | null } | null; x: number; y: number };

declare global {
  interface Window {
    __villageReady?: boolean;
    __debug?: Record<string, unknown>;
  }
}

const POLL_MS = 45_000;

export default function Village() {
  const sceneRef = useRef<VillageScene | null>(null);
  const prevShares = useRef<Map<string, number> | null>(null);
  const [snap, setSnap] = useState<VillageSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<Hover>({ b: null, v: null, x: 0, y: 0 });
  const [selected, setSelected] = useState<Building | null>(null);

  const model = useMemo(() => (snap ? buildModel(snap.tokens) : null), [snap]);
  const layout = useMemo(() => (model ? computeLayout(model.buildings, model.districts) : null), [model]);

  // load + poll
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch("/api/village", { cache: "no-store" });
        if (!r.ok) throw new Error(`village API returned ${r.status}`);
        const s = (await r.json()) as VillageSnapshot;
        if (alive) { setSnap(s); setError(null); }
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    };
    void load();
    const id = setInterval(load, POLL_MS);
    return () => { alive = false; clearInterval(id); };
  }, []);

  // mount the scene when the host element attaches (callback ref; React 19 runs the returned cleanup)
  const [scene, setScene] = useState<VillageScene | null>(null);
  const hostRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const lowFx = new URLSearchParams(window.location.search).has("lowfx");
    const s = new VillageScene(el, {
      onHover: (p, v, x, y) => setHover({ b: p?.building ?? null, v, x, y }),
      onSelect: (p) => setSelected(p?.building ?? null),
    }, { antialias: !lowFx });
    sceneRef.current = s;
    setScene(s);
    return () => { s.dispose(); sceneRef.current = null; setScene(null); };
  }, []);

  // push snapshot into the scene
  useEffect(() => {
    const s = scene;
    if (!s || !snap || !model || !layout) return;
    s.setVillage(model.buildings, model.districts, layout, snap.trades);
    // narrative rotation → wind direction: district with the biggest share gain since the previous snapshot
    const shares = new Map(model.districts.map((d) => [d.id, d.share]));
    const prev = prevShares.current;
    if (prev) {
      let best: { id: string; gain: number } | null = null;
      for (const [id, sh] of shares) { const g = sh - (prev.get(id) ?? sh); if (!best || g > best.gain) best = { id, gain: g }; }
      const shape = best && best.gain > 0 ? layout.districts.find((d) => d.id === best!.id) : undefined;
      s.setWindToward(shape ? (shape.a0 + shape.a1) / 2 : null, shape ? Math.min(0.8, 0.3 + best!.gain * 20) : 0);
    }
    prevShares.current = shares;
    window.__villageReady = true;
    window.__debug = {
      info: () => s.renderInfo(),
      frameTimes: () => [...s.frameTimes],
      buildings: () => model.buildings.map((b) => ({ id: b.id, symbol: b.symbol, hot: b.hot, ghost: b.ghost, heat: b.heatRatio, district: b.district })),
      hottest: () => [...model.buildings].filter((b) => b.hot).sort((a, b) => (b.heatRatio ?? 0) - (a.heatRatio ?? 0))[0]?.id ?? null,
      busiest: () => {
        const counts = new Map<string, number>();
        for (const v of s.sim.villagers) counts.set(v.building, (counts.get(v.building) ?? 0) + 1);
        return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      },
      select: (id: string | null) => s.select(id),
      villagersNear: (id: string, r: number) => { const p = s.pick(id); return p ? s.sim.countNear(s.doorOf(p), r) : -1; },
      villagerCount: () => s.sim.villagers.length,
      stress: (n: number) => s.stress(n),
      you: () => s.sim.get("__you__")?.route?.length ?? 0,
    };
  }, [scene, snap, model, layout]);

  const select = useCallback((id: string | null) => sceneRef.current?.select(id), []);

  return (
    <div className="village-root">
      <div ref={hostRef} className="village-canvas" data-testid="village" />
      <header className="topbar">
        <div className="brand">
          <h1>SolanaTown</h1>
          <p>Every building is a Solana token. Every walker is a real wallet that just traded it.</p>
        </div>
        <nav className="topnav">
          <a href="/almanac">Almanac</a>
          <WalletHouse scene={scene} tokens={snap?.tokens ?? null} />
        </nav>
      </header>
      {snap && (
        <div className="statusline num">
          {snap.tokens.length} tokens · {Object.values(snap.trades).reduce((s, t) => s + t.length, 0)} recent trades · snapshot {new Date(snap.generatedAt).toLocaleTimeString()} · tracking since {snap.tracking.since ? new Date(snap.tracking.since).toLocaleString() : "now"} ({snap.tracking.tokens} tokens)
        </div>
      )}
      {!snap && !error && <div className="loading">Surveying the long tail…</div>}
      {error && <div className="loading error" role="alert">Couldn&apos;t load the village: {error}. Retrying every 45s.</div>}
      {model && <Legend districts={model.districts} />}
      {(hover.b || hover.v) && !selected?.id?.startsWith("__") && <Tooltip hover={hover} />}
      <TownHall key={selected?.id ?? "none"} building={selected} snap={snap} onClose={() => select(null)} districts={model?.districts ?? []} />
    </div>
  );
}

function Tooltip({ hover }: { hover: Hover }) {
  const style = { left: hover.x + 16, top: hover.y + 16 };
  if (hover.v) {
    return (
      <div className="tooltip" style={style}>
        <div className="tt-title">Wallet <span className="num">{hover.v.wallet.slice(0, 4)}…{hover.v.wallet.slice(-4)}</span></div>
        <dl>
          <dt>Last trade</dt><dd>{hover.v.kind === "you" ? "you" : hover.v.kind}</dd>
          <dt>Size</dt><dd className="num">{hover.v.usd === null ? "unknown" : `$${fmt(hover.v.usd)}`}</dd>
        </dl>
      </div>
    );
  }
  const b = hover.b!;
  const m = b.metrics;
  const u = (n: number | null, p = "$") => (n === null ? "unknown" : `${p}${fmt(n)}`);
  return (
    <div className="tooltip" style={style}>
      <div className="tt-title">{b.symbol} <span className="tt-sub">{b.name}</span></div>
      <dl>
        <dt>Height · liquidity</dt><dd className="num">{u(m.liquidityUsd)}</dd>
        <dt>Cracks · top-10 hold</dt><dd className="num">{m.top10Pct === null ? "unknown" : `${m.top10Pct.toFixed(1)}%`}</dd>
        <dt>Heat · 1h vs own 23h</dt><dd className="num">{b.heatRatio === null ? "no baseline" : `${b.heatRatio.toFixed(2)}×`}{b.hot ? " · hot" : ""}</dd>
        <dt>Volume 1h / 24h</dt><dd className="num">{u(m.volumeH1)} / {u(m.volumeH24)}</dd>
        <dt>Buys / sells 1h</dt><dd className="num">{m.buysH1 ?? "?"} / {m.sellsH1 ?? "?"}</dd>
        <dt>Age{b.scaffolding ? " · scaffolding" : ""}</dt><dd className="num">{m.ageHours === null ? "unknown" : m.ageHours < 48 ? `${m.ageHours.toFixed(1)}h` : `${(m.ageHours / 24).toFixed(0)}d`}</dd>
        <dt>FDV</dt><dd className="num">{u(m.fdvUsd)}</dd>
        {b.boarded && (<><dt>Boarded door</dt><dd>{b.securityFlags.join("; ")}</dd></>)}
        {b.ghost && (<><dt>Ghost</dt><dd>{b.ghostReason}</dd></>)}
      </dl>
    </div>
  );
}

export type { District };

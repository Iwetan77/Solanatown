"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildModel, fmt, type Building, type District } from "@/sim/model";
import { computeLayout, type Layout, type PreviousSpots } from "@/sim/layout";
import type { VillageSnapshot } from "@/shared/types";
import { VillageScene, type Walker } from "./scene";
import { TownHall } from "./TownHall";
import { Legend } from "./Legend";
import { WalletHouse } from "./WalletHouse";
import { FoundCard, Search, walletsSeen, type Found } from "./Search";

type Hover = { b: Building | null; v: Walker | null; x: number; y: number };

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
  const [{ snap, layout }, setData] = useState<{ snap: VillageSnapshot | null; layout: Layout | null }>({ snap: null, layout: null });
  const spots = useRef<PreviousSpots | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<Hover>({ b: null, v: null, x: 0, y: 0 });
  const [walker,setWalker]=useState<Walker|null>(null);
  const [selected, setSelected] = useState<Building | null>(null);
  const [found, setFound] = useState<Found | null>(null);

  const model = useMemo(() => (snap ? buildModel(snap.tokens) : null), [snap]);

  // load + poll
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch("/api/village", { cache: "no-store" });
        if (!r.ok) throw new Error(`village API returned ${r.status}`);
        const s = (await r.json()) as VillageSnapshot;
        if (!alive) return;
        // Houses keep their spots across refreshes; only new or displaced ones move.
        const m = buildModel(s.tokens);
        const l = computeLayout(m.buildings, m.districts, 7, spots.current);
        spots.current = new Map(l.buildings.map((p) => [p.id, { x: p.x, z: p.z, district: p.district, slot: p.slot }]));
        setData({ snap: s, layout: l });
        setError(null);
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
      onWalker:setWalker,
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
      walkers: () => s.sim.villagers.filter((v) => v.kind !== "you").map((v) => v.wallet),
      focus: () => {
        const f = s.sim.focus;
        if (!f) return null;
        const pulled = s.sim.villagers.filter((v) => v.kind !== "you" && (v.building === f.building || f.crowd.has(v.id)));
        return { building: f.building, crowd: f.crowd.size, pulled: pulled.map((v) => `${v.state}:${Math.round(Math.hypot(v.mover.pos.x - f.at.x, v.mover.pos.z - f.at.z))}:${v.mover.maxSpeed.toFixed(1)}`) };
      },
      stress: (n: number) => s.stress(n),
      padBuildings: (n: number) => {
        const extra = Array.from({ length: Math.max(0, n - snap.tokens.length) }, (_, i) => {
          const t = snap.tokens[i % snap.tokens.length]!;
          return { ...t, address: `PerfTest${String(i).padStart(4, "0")}${t.address.slice(12)}`, symbol: `TEST${i}` };
        });
        if (!extra.length) return model.buildings.length;
        const m = buildModel([...snap.tokens, ...extra]);
        s.setVillage(m.buildings, m.districts, computeLayout(m.buildings, m.districts), snap.trades);
        return m.buildings.length;
      },
      you: () => s.tourTargets.length,
      tour: () => ({targets:s.tourTargets,route:s.sim.get("__you__")?.route??[],wallet:s.sim.get("__you__")?.wallet??null}),
      door: (id:string)=>s.doorOf(s.pick(id)!),
    };
  }, [scene, snap, model, layout]);

  const select = useCallback((id: string | null) => sceneRef.current?.select(id), []);
  const seen = useMemo(() => walletsSeen(snap, model?.buildings ?? []), [snap, model]);
  const findWallet = useCallback((w: string) => { sceneRef.current?.focusWallet(w); }, []);
  const lookupWallet = useCallback(async (address: string) => {
    setFound({ kind: "loading", address });
    try {
      const r = await fetch(`/api/lookup/${address}`, { cache: "no-store" });
      const body = await r.json();
      setFound("error" in body ? { kind: "error", message: body.error } : body);
    } catch { setFound({ kind: "error", message: "Lookup failed. Check your connection and try again." }); }
  }, []);

  const buildings = model?.buildings ?? [];
  const hot = buildings.filter(b=>b.hot).sort((a,b)=>b.heatRatio!-a.heatRatio!);
  const ghosts = buildings.filter(b=>b.ghost);
  const tail = buildings.filter(b=>!b.ghost && b.ring!=="center");
  const volume = tail.some(b=>b.metrics.volumeH24!==null) ? tail.reduce((n,b)=>n+(b.metrics.volumeH24??0),0) : null;
  const wallets = snap ? Math.min(400,new Set(Object.values(snap.trades).flat().map(t=>t.wallet)).size) : null;

  return (
    <div className="village-root">
      <div ref={hostRef} className="village-canvas" data-testid="village" />
      <header className="topbar">
        <h1>Solana<span>Town</span></h1>
        {snap && <div className="totals">
          <Stat label="Tokens" value={buildings.length} icon="M3 11L12 3L21 11V21H15V14H9V21H3Z" color="#df7644" />
          <Stat label="Long-tail 24h" value={volume===null?"unknown":"$"+fmt(volume)} title={volume===null?"unknown":"$"+volume.toLocaleString()+" across "+tail.filter(b=>b.metrics.volumeH24!==null).length+" pools"} icon="M2 9L12 3L22 9L12 15Z M2 13L12 19L22 13V17L12 23L2 17Z" color="#f5b526"/>
          <Stat label="Hot" value={hot.length} icon="M12 2Q24 13 18 20Q12 25 6 20Q1 16 7 8L9 13Q13 9 12 2Z" color="#ff5428"/>
          <Stat label="Ghosts" value={ghosts.length} icon="M4 21V10A8 8 0 0 1 20 10V21L16 18L12 21L8 18Z M9 10V12 M15 10V12" color="#bbb3ca"/>
          <Stat label="Villagers" value={wallets??"unknown"} icon="M7 8A5 5 0 1 1 17 8A5 5 0 1 1 7 8 M3 22Q3 14 12 14T21 22Z" color="#549fba"/>
        </div>}
        <WalletHouse scene={scene} tokens={snap?.tokens ?? null} />
      </header>
      {model && <Search buildings={model.buildings} seen={seen} onToken={(id) => select(id)} onWallet={findWallet} onFound={setFound} />}
      {found && model && <FoundCard found={found} buildings={model.buildings} seen={seen} onClose={() => setFound(null)}
        onToken={(id) => select(id)} onWallet={findWallet} />}
      {snap && <>
        <div className="statusline num">
          Snapshot {new Date(snap.generatedAt).toLocaleTimeString()} · Tracking since {snap.tracking.since ? new Date(snap.tracking.since).toLocaleString() : "unknown"} · {snap.tracking.tokens} tokens
        </div>
        <nav className="topnav">
          <button onClick={()=>{select(null); scene?.overview();}}>Village</button>
          <button disabled={!hot.length} onClick={()=>select(hot[0]!.id)}>Hottest</button>
          <button disabled={!ghosts.length} onClick={()=>select(ghosts[0]!.id)}>Ghost Town</button>
          <a href="/replay">Replay</a>
          <a href="/almanac">Almanac</a>
        </nav>
      </>}
      {!snap && !error && <div className="loading">Surveying the long tail…</div>}
      {error && <div className="loading error" role="alert">Couldn&apos;t load the village: {error}. Retrying every 45s.</div>}
      {model && <Legend districts={model.districts} />}
      {(hover.b || hover.v) && !selected?.id?.startsWith("__") && <Tooltip hover={hover} />}
      {walker && <aside className="walker-card">
        <button className="icon-btn" aria-label="Close villager" onClick={()=>setWalker(null)}>×</button>
        <h2>{walker.kind==="you"?"Your villager":"Villager"}</h2>
        <a href={"https://solscan.io/account/"+walker.wallet} target="_blank" rel="noreferrer">{walker.wallet}</a>
        <p>Last sampled trade · {walker.kind==="you"?"unknown":walker.kind+" "+walker.symbol} · {walker.usd===null?"unknown":"$"+fmt(walker.usd)}</p>
        <small>{walker.tradeAt ? new Date(walker.tradeAt).toLocaleString() : "unknown"}</small>
        {walker.kind!=="you" && <button className="primary report" onClick={()=>void lookupWallet(walker.wallet)}>Full wallet report</button>}
      </aside>}
      <TownHall key={selected?.id ?? "none"} building={selected} snap={snap} onClose={() => select(null)} districts={model?.districts ?? []}
        outOfRing={!!selected && !!layout?.buildings.find((p) => p.id === selected.id)?.ringFallback} />
    </div>
  );
}

function Stat({icon,color,label,value,title}:{icon:string;color:string;label:string;value:string|number;title?:string}) {
  return <div title={title??(label+" · "+value)}>
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path d={icon} fill={color} stroke="#643d25" strokeWidth="1.6" strokeLinejoin="round"/></svg>
    <span>{label}<b className="num">{value}</b></span>
  </div>;
}

function Tooltip({ hover }: { hover: Hover }) {
  const style = { left: Math.max(4,Math.min(window.innerWidth-308, hover.x+16)), top: Math.max(4,Math.min(window.innerHeight-300,hover.y+16)) };
  if (hover.v) {
    return (
      <div className="tooltip" style={style}>
        <div className="tt-title">Wallet <span className="num">{hover.v.wallet.slice(0, 4)}…{hover.v.wallet.slice(-4)}</span></div>
        <dl>
          <dt>Last trade</dt><dd>{hover.v.kind === "you" ? "you" : hover.v.kind+" "+hover.v.symbol}</dd>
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
        <dt>Roof · district</dt><dd>{b.district}</dd>
        <dt>Height · liquidity</dt><dd className="num">{u(m.liquidityUsd)}</dd>
        <dt>Cracks · top-10 hold</dt><dd className="num">{m.top10Pct === null ? "unknown" : `${m.top10Pct.toFixed(1)}%`}</dd>
        <dt>Heat · 1h vs prior baseline</dt><dd className="num">{b.heatRatio === null ? "unknown" : `${b.heatRatio.toFixed(2)}×`}{b.hot ? " · hot" : ""}</dd>
        <dt>Volume 1h / 24h</dt><dd className="num">{u(m.volumeH1)} / {u(m.volumeH24)}</dd>
        <dt>Buys / sells 1h</dt><dd className="num">{m.buysH1 ?? "unknown"} / {m.sellsH1 ?? "unknown"}</dd>
        <dt>Age{b.scaffolding ? " · scaffolding" : ""}</dt><dd className="num">{m.ageHours === null ? "unknown" : m.ageHours < 48 ? `${m.ageHours.toFixed(1)}h` : `${(m.ageHours / 24).toFixed(0)}d`}</dd>
        <dt>FDV</dt><dd className="num">{u(m.fdvUsd)}</dd>
        {b.boarded && (<><dt>Boarded door</dt><dd>{b.securityFlags.join("; ")}</dd></>)}
        {b.ghost && (<><dt>Ghost</dt><dd>{b.ghostReason}</dd></>)}
      </dl>
    </div>
  );
}

export type { District };

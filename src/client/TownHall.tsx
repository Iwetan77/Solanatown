"use client";
import { useEffect, useMemo, useState } from "react";
import type { Building, District } from "@/sim/model";
import { fmt } from "@/sim/model";
import type { VillageSnapshot } from "@/shared/types";
import type { TokenDetail } from "@/server/detail";
import { verdict, type Verdict, type VerdictInput } from "@/verdict/rules";
import { renderShareCard } from "./shareCard";
import { Attribution } from "./Attribution";

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const money = (n: number | null | undefined) => (n === null || n === undefined ? "unknown" : `$${fmt(n)}`);

export function verdictInputFor(b: Building, d: TokenDetail | null, snap: VillageSnapshot | null): VerdictInput {
  const tok = snap?.tokens.find((t) => t.address === b.id) ?? null;
  const info = d?.info.ok ? d.info.value : tok?.info ?? null;
  let removed: number | null = null;
  if (d?.liquidityEvents.ok) {
    const since = Date.now() - 24 * 3600_000;
    const events = d.liquidityEvents.value.filter(e=>/remove/i.test(e.kind) && Date.parse(e.ts)>=since);
    if(events.every(e=>e.usd!==null)) removed=events.reduce((sum,e)=>sum+e.usd!,0);
  }
  return {
    symbol: b.symbol,
    liquidityUsd: b.metrics.liquidityUsd,
    peakLiquidityUsd: b.metrics.peakLiqRecorded,
    top10Pct: info?.top10Pct ?? null,
    mintAuthority: info?.mintAuthority ?? "unknown",
    freezeAuthority: info?.freezeAuthority ?? "unknown",
    honeypot: info?.honeypot ?? "unknown",
    ageHours: b.metrics.ageHours,
    devHoldingPct: info?.devHoldingPct ?? null,
    buysH1: b.metrics.buysH1,
    sellsH1: b.metrics.sellsH1,
    volumeH24: b.metrics.volumeH24,
    gtScore: info?.gtScore ?? null,
    liquidityRemovedUsd24h: removed,
  };
}

export function TownHall({ building, snap, onClose, districts, outOfRing = false }: { building: Building | null; snap: VillageSnapshot | null; onClose: () => void; districts: District[]; outOfRing?: boolean }) {
  const [detail, setDetail] = useState<TokenDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [share, setShare] = useState<{ url: string; blob: Blob } | null>(null);
  useEffect(()=>()=>{if(share) URL.revokeObjectURL(share.url);},[share]);
  const loading = Boolean(building) && !detail && !err;

  // parent keys this component by token, so state starts fresh for each building
  useEffect(() => {
    if (!building) return;
    let alive = true;
    fetch(`/api/token/${building.id}?pool=${building.poolAddress}`)
      .then(async (r) => { if (!r.ok) throw new Error(`token API returned ${r.status}`); return (await r.json()) as TokenDetail; })
      .then((d) => { if (alive) setDetail(d); })
      .catch((e: Error) => { if (alive) setErr(e.message); });
    return () => { alive = false; };
  }, [building]);

  const v: Verdict | null = useMemo(() => (building ? verdict(verdictInputFor(building, detail, snap)) : null), [building, detail, snap]);
  if (!building || !v) return null;
  const b = building;
  const district = districts.find((d) => d.id === b.district);

  const copyCA = async () => {
    try { await navigator.clipboard.writeText(b.id); (window as unknown as { __lastCopied?: string }).__lastCopied = b.id; setCopied("Address copied"); } catch { setCopied("Copy blocked by the browser"); }

  };
  const makeShare = async () => {
    const input=verdictInputFor(b,detail,snap);
    const blob = await renderShareCard({...b,metrics:{...b.metrics,top10Pct:input.top10Pct}}, v, district?.name ?? b.district);
    const url = URL.createObjectURL(blob);
    setShare({ url, blob });
    (window as unknown as { __lastShare?: { size: number; type: string } }).__lastShare = { size: blob.size, type: blob.type };
  };
  const copyShare = async () => {
    if (!share) return;
    try { await navigator.clipboard.write([new ClipboardItem({ "image/png": share.blob })]); setCopied("Card copied"); } catch { setCopied("Copy blocked: use Download"); }
  };

  return (
    <aside className="townhall" aria-label={`Town Hall: ${b.symbol}`} data-testid="townhall">
      <header className="th-head">
        <div>
          <h2>{b.symbol}</h2>
          <p className="th-name">{b.name} · {district?.name ?? b.district}{b.ghost ? " · Ghost Town" : ""}</p>
          {outOfRing && <p className="th-name">Stands in the {b.ring === "frontier" ? "middle" : "frontier"} ring: its district had no free plot in the {b.ring} ring.</p>}
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close Town Hall">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3 L13 13 M13 3 L3 13" stroke="currentColor" strokeWidth="1.6" /></svg>
        </button>
      </header>

      <div className="ca">
        <code className="num" title={b.id}>{short(b.id)}</code>
        <button onClick={copyCA} data-testid="copy-ca">Copy address</button>
        <a href={`https://solscan.io/token/${b.id}`} target="_blank" rel="noreferrer">Solscan</a>
        {copied && <span className="toast" role="status">{copied}</span>}
      </div>

      <section className={`verdict band-${v.band.toLowerCase()}`} data-testid="verdict">
        <div className="score">
          <span className="num big">{v.score}</span>
          <span className="band">{v.band}</span>
        </div>
        <p className="verdict-lede">
          {v.reasons.length === 0 ? "No checked rule deducted a point." : `${v.reasons.length} rule${v.reasons.length > 1 ? "s" : ""} deducted ${v.reasons.reduce((n,r)=>n+r.points,0)} points. Scores stop at zero.`}
          {loading && " Checking holders and security…"}
        </p>
        <ol className="reasons">
          {v.reasons.map((r) => (
            <li key={r.id} data-testid="reason"><span>{r.text}</span><b className="num">−{r.points}</b></li>
          ))}
        </ol>
        {v.unchecked.length > 0 && (
          <details className="unchecked">
            <summary>Couldn&apos;t check ({v.unchecked.length})</summary>
            <ul>{v.unchecked.map((u) => <li key={u.id}>{u.text}</li>)}</ul>
          </details>
        )}
        {v.passed.length > 0 && (
          <details className="passed">
            <summary>Passed ({v.passed.length})</summary>
            <ul>{v.passed.map((u) => <li key={u.id}>{u.text}</li>)}</ul>
          </details>
        )}
      </section>

      <section className="share">
        <button className="primary" disabled={loading} onClick={makeShare} data-testid="share">Make share card</button>
        {share && (
          <div className="share-out">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={share.url} alt={`Share card for ${b.symbol}: verdict ${v.score} ${v.band}`} data-testid="share-img" />
            <div className="row">
              <a className="btn" href={share.url} download={`solanatown-${b.symbol}.png`}>Download PNG</a>
              <button onClick={copyShare}>Copy image</button>
            </div>
          </div>
        )}
      </section>

      <section className="metrics">
        <Metric label="Liquidity (main pool)" value={money(b.metrics.liquidityUsd)} />
        <Metric label="Liquidity (all pools)" value={money(detail?.totalLiquidityUsd)} />
        <Metric label="Price" value={detail?.priceUsd != null ? `$${detail.priceUsd.toPrecision(4)}` : "unknown"} />
        <Metric label="FDV" value={money(b.metrics.fdvUsd)} />
        <Metric label="Volume 24h" value={money(b.metrics.volumeH24)} />
        <Metric label="Heat (1h vs own baseline)" value={b.heatRatio === null ? "unknown" : `${b.heatRatio.toFixed(2)}×`} />
        <Metric label="Pool age" value={b.metrics.ageHours === null ? "unknown" : b.metrics.ageHours < 48 ? `${b.metrics.ageHours.toFixed(1)} hours` : `${(b.metrics.ageHours / 24).toFixed(0)} days`} />
        <Metric label="Holders" value={((detail?.info.ok?detail.info.value.holders:null)??b.metrics.holders)?.toLocaleString()??"unknown"} />
        <Metric label="Top 10 ownership" value={((detail?.info.ok?detail.info.value.top10Pct:null)??b.metrics.top10Pct)?.toFixed(2).concat("%")??"unknown"} />
      </section>

      <section>
        <h3>Price · up to 7 days · {detail?.ohlcv.ok ? detail.ohlcv.value.length : "unknown"} hourly candles</h3>
        {detail ? (detail.ohlcv.ok ? <PriceChart rows={detail.ohlcv.value} /> : <p className="muted">Unknown: {detail.ohlcv.reason}</p>) : <p className="muted">{err ?? "Loading…"}</p>}
      </section>

      <section>
        <h3>Top holders</h3>
        {detail ? (detail.holders.ok ? (
          <ol className="holders">
            {detail.holders.value.list.slice(0, 10).map((h) => (
              <li key={h.address}><code className="num">{short(h.address)}</code>{h.label && <span className="tag">{h.label}</span>}<span className="num">{h.pct === null ? "unknown" : `${h.pct.toFixed(2)}%`}</span></li>
            ))}
          </ol>
        ) : <p className="muted">Unknown: {detail.holders.reason}</p>) : <p className="muted">Loading…</p>}
      </section>

      <section>
        <h3>Security</h3>
        {(() => {
          const info = detail?.info.ok ? detail.info.value : null;
          if (!info) return <p className="muted">{detail ? `Unknown: ${detail.info.ok ? "" : detail.info.reason}` : "Loading…"}</p>;
          return (
            <ul className="flags">
              <Flag label="Mint authority" v={info.mintAuthority} bad="yes" />
              <Flag label="Freeze authority" v={info.freezeAuthority} bad="yes" />
              <Flag label="Honeypot" v={info.honeypot} bad="yes" />
              <li><span>Launchpad</span><span className="num">{info.launchpad ? (info.launchpad.completed ? "graduated" : `${info.launchpad.graduationPct ?? "unknown"}% to graduation`) : "none reported"}</span></li>
            </ul>
          );
        })()}
      </section>

      <section>
        <h3>Liquidity events · latest {detail?.liquidityEvents.ok ? detail.liquidityEvents.value.length : "unknown"}</h3>
        {detail ? (detail.liquidityEvents.ok ? (
          detail.liquidityEvents.value.length ? (
            <ul className="events">
              {detail.liquidityEvents.value.slice(0, 8).map((e) => (
                <li key={e.tx + e.kind}><span className={/remove/i.test(e.kind) ? "neg" : "pos"}>{e.kind}</span><span className="num">{money(e.usd)}</span><span className="num muted">{new Date(e.ts).toLocaleString()}</span></li>
              ))}
            </ul>
          ) : <p className="muted">No liquidity events reported.</p>
        ) : <p className="muted">Unknown: {detail.liquidityEvents.reason}</p>) : <p className="muted">Loading…</p>}
      </section>

      <section>
        <h3>Pools</h3>
        {detail?.pools.length ? (
          <ul className="pools">{detail.pools.slice(0, 5).map((p) => <li key={p.address}><span>{p.name}</span><span className="muted">{p.dex ?? "unknown"}</span><span className="num">{money(p.liquidityUsd)}</span></li>)}</ul>
        ) : <p className="muted">{detail ? "No pools reported." : "Loading…"}</p>}
      </section>

      <Attribution />
    </aside>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="metric"><span>{label}</span><b className="num">{value}</b></div>;
}

function Flag({ label, v, bad }: { label: string; v: string; bad: string }) {
  const cls = v === "unknown" ? "unknown" : v === bad ? "bad" : "good";
  const text = v === "unknown" ? "unknown" : v === bad ? (label === "Honeypot" ? "flagged" : "enabled") : (label === "Honeypot" ? "not flagged" : "revoked");
  return <li><span>{label}</span><span className={`flag ${cls}`}>{text}</span></li>;
}

function PriceChart({ rows }: { rows: Array<[number, number, number, number, number, number]> }) {
  if (rows.length < 2) return <p className="muted">Not enough candles yet ({rows.length}).</p>;
  const W = 360, H = 120, VH = 28;
  const closes = rows.map((r) => r[4]);
  const lo = Math.min(...rows.map((r) => r[3])), hi = Math.max(...rows.map((r) => r[2]));
  const vmax = Math.max(...rows.map((r) => r[5])) || 1;
  const x = (i: number) => (i / (rows.length - 1)) * W;
  const y = (p: number) => (hi === lo ? H / 2 : H - ((p - lo) / (hi - lo)) * (H - 8) - 4);
  const path = closes.map((c, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(c).toFixed(1)}`).join("");
  const first = closes[0]!, last = closes[closes.length - 1]!;
  const chg = first>0 ? ((last-first)/first)*100 : null;
  const change=chg===null?"unknown":(chg>=0?"+":"")+chg.toFixed(1)+"%";
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H + VH}`} role="img" aria-label={`Price change ${change} across ${rows.length} hourly candles`}>
        {rows.map((r, i) => <rect key={r[0]} x={x(i) - 0.8} y={H + VH - (r[5] / vmax) * VH} width={1.6} height={(r[5] / vmax) * VH} fill="#4a4460"><title>{new Date(r[0]*1000).toISOString()} · close ${r[4]} · volume ${r[5]}</title></rect>)}
        <path d={path} fill="none" stroke={(chg??0) >= 0 ? "#26703a" : "#b72d21"} strokeWidth="1.6" />
      </svg>
      <figcaption className="num">{rows.length} hourly candles · {change} · high ${hi.toPrecision(3)} · low ${lo.toPrecision(3)}</figcaption>
    </figure>
  );
}

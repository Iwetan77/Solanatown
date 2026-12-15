"use client";
import { useMemo, useRef, useState } from "react";
import { fmt, type Building } from "@/sim/model";
import type { LookupResult, TokenLookup, VillageSnapshot, WalletReport } from "@/shared/types";

const SOLANA_ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const usd = (n: number | null) => (n === null ? "unknown" : `${n < 0 ? "−" : ""}$${fmt(Math.abs(n))}`);
const signedUsd = (n: number | null) => (n === null ? "unknown" : `${n > 0 ? "+" : n < 0 ? "−" : ""}$${fmt(Math.abs(n))}`);
function ago(iso?: string) {
  if (!iso) return "time unknown";
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
}

type Trade = VillageSnapshot["trades"][string][number];
type WalletSeen = { wallet: string; trade: Trade; symbol: string; tokenId: string };
type Option =
  | { type: "token"; b: Building }
  | { type: "walker"; w: WalletSeen }
  | { type: "lookup"; address: string };
export type Found = LookupResult | { kind: "error"; message: string } | { kind: "loading"; address: string };

/** Latest sampled trade per wallet across the snapshot. */
export function walletsSeen(snap: VillageSnapshot | null, buildings: Building[]): Map<string, WalletSeen> {
  const out = new Map<string, WalletSeen>();
  if (!snap) return out;
  const sym = new Map(buildings.map((b) => [b.id, b.symbol]));
  for (const [tokenId, trades] of Object.entries(snap.trades)) for (const t of trades) {
    const prev = out.get(t.wallet);
    if (!prev || Date.parse(t.ts) > Date.parse(prev.trade.ts)) out.set(t.wallet, { wallet: t.wallet, trade: t, tokenId, symbol: sym.get(tokenId) ?? "unknown" });
  }
  return out;
}

export function Search({ buildings, seen, onToken, onWallet, onFound }: {
  buildings: Building[];
  seen: Map<string, WalletSeen>;
  onToken: (id: string) => void;
  onWallet: (wallet: string) => void;
  onFound: (f: Found | null) => void;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const options = useMemo<Option[]>(() => {
    const raw = q.trim();
    const t = raw.toLowerCase().replace(/^\$/, "");
    if (!t) return [];
    const scored = buildings.flatMap((b) => {
      const s = b.symbol.toLowerCase(), n = b.name.toLowerCase();
      const rank = s === t || b.id === raw ? 0 : s.startsWith(t) || b.id.startsWith(raw) ? 1 : n.includes(t) ? 2 : -1;
      return rank < 0 ? [] : [{ b, rank }];
    }).sort((x, y) => x.rank - y.rank || (y.b.metrics.liquidityUsd ?? 0) - (x.b.metrics.liquidityUsd ?? 0)).slice(0, 6);
    const out: Option[] = scored.map(({ b }) => ({ type: "token", b }));
    if (raw.length >= 3) for (const w of seen.values()) {
      if (out.length >= 9) break;
      if (w.wallet.startsWith(raw) || (raw.length >= 6 && w.wallet.toLowerCase().includes(t))) out.push({ type: "walker", w });
    }
    if (SOLANA_ADDR.test(raw) && !out.some((o) => (o.type === "token" && o.b.id === raw))) out.push({ type: "lookup", address: raw });
    return out;
  }, [q, buildings, seen]);

  async function lookup(address: string) {
    onFound({ kind: "loading", address });
    try {
      const r = await fetch(`/api/lookup/${address}`, { cache: "no-store" });
      const body = await r.json() as LookupResult | { error: string };
      onFound("error" in body ? { kind: "error", message: body.error } : body);
    } catch {
      onFound({ kind: "error", message: "Lookup failed. Check your connection and try again." });
    }
  }

  function choose(o: Option | undefined) {
    if (!o) return;
    setOpen(false);
    input.current?.blur();
    if (o.type === "token") { onFound(null); onToken(o.b.id); setQ(o.b.symbol); }
    else if (o.type === "walker") { onWallet(o.w.wallet); void lookup(o.w.wallet); setQ(o.w.wallet); }
    else {
      if (seen.has(o.address)) onWallet(o.address);
      void lookup(o.address);
    }
  }

  return (
    <div className="search" role="search">
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5" fill="none" stroke="currentColor" strokeWidth="2.6" /><path d="M15 15L21 21" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" /></svg>
      <input
        ref={input}
        value={q}
        data-testid="search"
        placeholder="Search token, CA or wallet"
        aria-label="Search token symbol, contract address or wallet"
        aria-expanded={open && options.length > 0}
        aria-controls="search-options"
        role="combobox"
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(options.length - 1, a + 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
          else if (e.key === "Enter") choose(options[active]);
          else if (e.key === "Escape") { setQ(""); setOpen(false); }
        }}
      />
      {open && q.trim() && (
        <ul id="search-options" role="listbox" className="search-options">
          {options.map((o, i) => (
            <li key={o.type + (o.type === "token" ? o.b.id : o.type === "walker" ? o.w.wallet : o.address)} role="option" aria-selected={i === active}
              className={i === active ? "active" : ""} onMouseDown={(e) => { e.preventDefault(); choose(o); }} onMouseEnter={() => setActive(i)}>
              {o.type === "token" && <><b>{o.b.symbol}</b><span>{o.b.name}</span><em className="num">{o.b.hot ? "🔥 " : o.b.ghost ? "ghost · " : ""}{usd(o.b.metrics.liquidityUsd)} liq</em></>}
              {o.type === "walker" && <><b className="num">{short(o.w.wallet)}</b><span>walking · {o.w.trade.kind} {o.w.symbol}</span><em className="num">{usd(o.w.trade.usd)} · {ago(o.w.trade.ts)}</em></>}
              {o.type === "lookup" && <><b className="num">{short(o.address)}</b><span>Look up this wallet or token</span><em>CoinGecko</em></>}
            </li>
          ))}
          {!options.length && <li className="empty">No token on the map matches. Paste a full contract or wallet address to look it up.</li>}
        </ul>
      )}
    </div>
  );
}

export function FoundCard({ found, buildings, seen, onClose, onToken, onWallet }: {
  found: Found; buildings: Building[]; seen: Map<string, WalletSeen>;
  onClose: () => void; onToken: (id: string) => void; onWallet: (wallet: string) => void;
}) {
  const onMap = new Map(buildings.map((b) => [b.id, b]));
  return (
    <aside className="found-card" data-testid="found" aria-live="polite">
      <button className="icon-btn" aria-label="Close search result" onClick={onClose}>×</button>
      {found.kind === "loading" && <p>Looking up <span className="num">{short(found.address)}</span> on CoinGecko…</p>}
      {found.kind === "error" && <p role="alert">{found.message}</p>}
      {found.kind === "unknown" && <><h2>Nothing found</h2><p>CoinGecko returned no Solana token, balances or PnL for <span className="num">{short(found.address)}</span>.</p></>}
      {found.kind === "token" && <TokenFound t={found.token} onMap={onMap} onToken={onToken} />}
      {found.kind === "wallet" && <WalletFound w={found.wallet} onMap={onMap} seen={seen.get(found.wallet.address)} onToken={onToken} onWallet={onWallet} />}
    </aside>
  );
}

function TokenFound({ t, onMap, onToken }: { t: TokenLookup; onMap: Map<string, Building>; onToken: (id: string) => void }) {
  const b = onMap.get(t.address);
  return <>
    <h2>{t.symbol} <small>{t.name}</small></h2>
    <p className="found-links"><a href={`https://solscan.io/token/${t.address}`} target="_blank" rel="noreferrer">Solscan</a>
      {t.topPool && <a href={`https://www.geckoterminal.com/solana/pools/${t.topPool}`} target="_blank" rel="noreferrer">GeckoTerminal</a>}</p>
    <dl className="found-stats">
      <dt>Price</dt><dd className="num">{t.priceUsd === null ? "unknown" : `$${t.priceUsd.toPrecision(4)}`}</dd>
      <dt>Liquidity</dt><dd className="num">{usd(t.liquidityUsd)}</dd>
      <dt>Volume 24h</dt><dd className="num">{usd(t.volumeH24)}</dd>
      <dt>FDV</dt><dd className="num">{usd(t.fdvUsd)}</dd>
    </dl>
    {b ? <button className="primary" onClick={() => onToken(b.id)}>Open its house</button>
      : <p className="note">Not in the village right now. The map shows a rotating sample of the most active Solana pools.</p>}
  </>;
}

function WalletFound({ w, onMap, seen, onToken, onWallet }: {
  w: WalletReport; onMap: Map<string, Building>; seen?: WalletSeen; onToken: (id: string) => void; onWallet: (wallet: string) => void;
}) {
  const mapped = (w.positions ?? []).filter((p) => onMap.has(p.address));
  return <>
    <h2>Wallet <span className="num">{short(w.address)}</span></h2>
    <p className="found-links"><a href={`https://solscan.io/account/${w.address}`} target="_blank" rel="noreferrer">Solscan</a>
      <button className="linkish" onClick={() => void navigator.clipboard?.writeText(w.address)}>Copy address</button></p>
    <dl className="found-stats">
      <dt>Portfolio</dt><dd className="num">{usd(w.totalValueUsd)}{w.positions ? ` · ${w.positions.length} tokens` : ""}</dd>
      <dt>Total PnL</dt><dd className={`num ${w.pnl === null ? "" : w.pnl >= 0 ? "up" : "down"}`}>{signedUsd(w.pnl)}</dd>
      <dt>Realized</dt><dd className="num">{signedUsd(w.realizedPnlUsd)}</dd>
      <dt>Unrealized</dt><dd className="num">{signedUsd(w.unrealizedPnlUsd)}</dd>
    </dl>
    {seen
      ? <p className="walking">Walking in the village · last sampled trade: <b>{seen.trade.kind} {seen.symbol}</b> for {usd(seen.trade.usd)}, {ago(seen.trade.ts)}. <button className="linkish" onClick={() => onWallet(w.address)}>Find walker</button></p>
      : <p className="note">Not among the wallets walking in the village (their trades aren&apos;t in the sampled latest trades).</p>}
    {mapped.length > 0 && <><h3>Holdings with a house here</h3>
      <div className="chips">{mapped.map((p) => <button key={p.address} onClick={() => onToken(p.address)}>{p.symbol} <span className="num">{usd(p.valueUsd)}</span></button>)}</div></>}
    {w.positions && w.positions.length > 0 && <><h3>Top holdings</h3>
      <ul className="found-list">{w.positions.slice(0, 8).map((p) => <li key={p.address}><span>{p.symbol}</span><span className="num">{usd(p.valueUsd)}</span></li>)}</ul></>}
    {w.bestTrades.length > 0 && <><h3>Best realized trades</h3>
      <ul className="found-list">{w.bestTrades.map((p) => <li key={p.address}><span>{p.symbol}</span><span className="num up">{signedUsd(p.realizedUsd)}</span></li>)}</ul></>}
    {w.worstTrades.length > 0 && <><h3>Worst realized trades</h3>
      <ul className="found-list">{w.worstTrades.map((p) => <li key={p.address}><span>{p.symbol}</span><span className="num down">{signedUsd(p.realizedUsd)}</span></li>)}</ul></>}
    <p className="note">Solana balances and PnL from CoinGecko on-chain wallet data.</p>
  </>;
}

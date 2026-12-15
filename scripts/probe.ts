/**
 * Phase 0 probe: call each verified CoinGecko onchain endpoint once with the real key
 * and save the raw JSON to fixtures/<name>.json. Endpoints the key's plan cannot access
 * (CoinGecko error 10005 / HTTP 401/403 plan restriction) are recorded in
 * fixtures/_unavailable.json instead of being faked.
 */
import fs from "node:fs";
import path from "node:path";
import { loadEnvLocal } from "./loadEnv";
import { CG_BASE, CG_HEADER, NETWORK, readCgEnv, type CgTier } from "../src/server/cgConfig";

loadEnvLocal();
const { key, tier: envTier } = readCgEnv();
const OUT = path.join(process.cwd(), "fixtures");
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let tier: CgTier = envTier;

type Res = { status: number; body: unknown };
async function call(p: string): Promise<Res> {
  for (let attempt = 0; attempt < 4; attempt++) {
    await sleep(400); // ~150 rpm ceiling for the probe
    const r = await fetch(`${CG_BASE[tier]}${p}`, { headers: { [CG_HEADER[tier]]: key, accept: "application/json" } });
    const text = await r.text();
    let body: unknown = text;
    try { body = JSON.parse(text); } catch { /* keep text */ }
    if (r.status === 429) { await sleep(2000 * 2 ** attempt); continue; }
    return { status: r.status, body };
  }
  return { status: 429, body: "rate limited after retries" };
}

function errCode(body: unknown): number | undefined {
  const b = body as { status?: { error_code?: number }; error_code?: number } | undefined;
  return b?.status?.error_code ?? b?.error_code;
}

const unavailable: Record<string, { path: string; status: number; detail: unknown }> = {};
const saved: string[] = [];
let hardFail = false;

async function probe(name: string, p: string): Promise<unknown> {
  const { status, body } = await call(p);
  if (status === 200) {
    fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(body, null, 2));
    saved.push(name);
    console.log(`ok   ${name.padEnd(22)} ${p.replace(/\?.*/, "?…")}`);
    return body;
  }
  const code = errCode(body);
  const restricted = code === 10005 || status === 401 || status === 403;
  const detail = typeof body === "string" ? body.slice(0, 200) : body;
  if (restricted) {
    unavailable[name] = { path: p, status, detail };
    console.log(`plan ${name.padEnd(22)} HTTP ${status} code ${code ?? "-"} (not on this plan)`);
  } else {
    hardFail = true;
    console.log(`FAIL ${name.padEnd(22)} HTTP ${status} ${JSON.stringify(detail).slice(0, 200)}`);
  }
  return undefined;
}

async function detectTier(): Promise<void> {
  const r = await call("/ping");
  const code = errCode(r.body);
  if (r.status === 200) return;
  if (code === 10010 || code === 10011) {
    tier = tier === "pro" ? "demo" : "pro";
    const r2 = await call("/ping");
    if (r2.status === 200) { console.log(`note: key is a ${tier} key; set COINGECKO_API_TIER=${tier} in .env.local`); return; }
  }
  throw new Error(`ping failed: HTTP ${r.status} code ${code ?? "-"}`);
}

type PoolList = { data: Array<{ attributes: { address: string }; relationships: { base_token: { data: { id: string } } } }> };
type TradeList = { data: Array<{ attributes: { tx_from_address: string } }> };
type CatList = { data: Array<{ id: string }> };

async function main() {
  await detectTier();
  console.log(`tier: ${tier}`);
  const N = NETWORK;
  const trending = (await probe("trending_pools", `/onchain/networks/${N}/trending_pools?include=base_token,quote_token,dex&page=1`)) as PoolList | undefined;
  await probe("new_pools", `/onchain/networks/${N}/new_pools?include=base_token,quote_token,dex&page=1`);
  const top = (await probe("top_pools", `/onchain/networks/${N}/pools?include=base_token,quote_token,dex&page=1&sort=h24_volume_usd_desc`)) as PoolList | undefined;

  const firstPool = (top ?? trending)?.data.find((d) => d.relationships.base_token.data.id.startsWith(`${N}_`));
  if (!firstPool) throw new Error("no pools returned; cannot probe pool-dependent endpoints");
  const pool = firstPool.attributes.address;
  // pick a long-tail token (not the top pool, which is usually SOL/USDC) for token endpoints
  const tail = (trending ?? top)?.data[Math.min(3, ((trending ?? top)?.data.length ?? 1) - 1)] ?? firstPool;
  const token = tail.relationships.base_token.data.id.slice(N.length + 1);
  const tailPool = tail.attributes.address;

  await probe("pool", `/onchain/networks/${N}/pools/${tailPool}?include=base_token,quote_token,dex&include_volume_breakdown=true`);
  await probe("pool_ohlcv", `/onchain/networks/${N}/pools/${tailPool}/ohlcv/hour?aggregate=1&limit=168&currency=usd`);
  const trades = (await probe("pool_trades", `/onchain/networks/${N}/pools/${tailPool}/trades`)) as TradeList | undefined;
  // Liquidity events are tracked only for some DEXes ("not tracked for this network or DEX" -> HTTP 400).
  // Try one pool per DEX until one is tracked, and record which DEXes were refused.
  const byDex = new Map<string, string>();
  for (const d of [...(top?.data ?? []), ...(trending?.data ?? [])]) {
    const dex = (d.relationships as unknown as { dex?: { data?: { id: string } } }).dex?.data?.id ?? "?";
    if (!byDex.has(dex)) byDex.set(dex, d.attributes.address);
  }
  const untracked: string[] = [];
  let gotEvents = false;
  for (const [dex, addr] of byDex) {
    const r = await call(`/onchain/networks/${N}/pools/${addr}/liquidity_events`);
    if (r.status === 200) {
      fs.writeFileSync(path.join(OUT, "liquidity_events.json"), JSON.stringify(r.body, null, 2));
      saved.push("liquidity_events");
      console.log(`ok   ${"liquidity_events".padEnd(22)} dex=${dex}`);
      gotEvents = true;
      break;
    }
    untracked.push(`${dex} (HTTP ${r.status})`);
  }
  if (!gotEvents) { hardFail = true; console.log(`FAIL liquidity_events on every DEX: ${untracked.join(", ")}`); }
  else if (untracked.length) console.log(`note liquidity_events not tracked for: ${untracked.join(", ")}`);
  fs.writeFileSync(path.join(OUT, "_liquidity_dex_support.json"), JSON.stringify({ untracked }, null, 2));
  void pool;
  await probe("token_info", `/onchain/networks/${N}/tokens/${token}/info`);
  await probe("token_data", `/onchain/networks/${N}/tokens/${token}?include=top_pools`);
  await probe("top_holders", `/onchain/networks/${N}/tokens/${token}/top_holders?holders=20`);
  await probe("holders_chart", `/onchain/networks/${N}/tokens/${token}/holders_chart?days=7`);
  await probe("top_traders", `/onchain/networks/${N}/tokens/${token}/top_traders?traders=20`);
  const cats = (await probe("categories", `/onchain/categories?sort=h24_volume_usd_desc&page=1`)) as CatList | undefined;
  await probe("category_pools", `/onchain/categories/${cats?.data[0]?.id ?? "pump-fun"}/pools?include=base_token&sort=h24_volume_usd_desc&page=1`);
  const wallet = trades?.data[0]?.attributes.tx_from_address;
  if (wallet) {
    await probe("wallet_balances", `/onchain/wallets/${wallet}/balances?networks=${N}`);
    await probe("wallet_pnl", `/onchain/wallets/${wallet}/pnl?networks=${N}`);
  } else {
    hardFail = true;
    console.log("FAIL wallet endpoints: no trade wallet to probe with");
  }
  await probe("search_pools", `/onchain/search/pools?query=bonk&network=${N}&include=base_token`);
  await probe("megafilter", `/onchain/pools/megafilter?networks=${N}&sort=h24_volume_usd_desc&page=1&include=base_token`);

  fs.writeFileSync(path.join(OUT, "_unavailable.json"), JSON.stringify({ tier, probedAt: new Date().toISOString(), unavailable }, null, 2));
  console.log(`\nsaved ${saved.length} fixtures; ${Object.keys(unavailable).length} not on plan`);
  if (hardFail) process.exit(1);
}

main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });

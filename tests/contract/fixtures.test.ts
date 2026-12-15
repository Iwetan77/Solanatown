import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { ZodType } from "zod";
import * as S from "@/server/schemas";

const FIX = path.join(__dirname, "../../fixtures");
const cases: Array<[string, ZodType]> = [
  ["trending_pools", S.PoolList],
  ["new_pools", S.PoolList],
  ["top_pools", S.PoolList],
  ["megafilter", S.PoolList],
  ["search_pools", S.PoolList],
  ["category_pools", S.PoolList],
  ["pool", S.PoolOne],
  ["pool_ohlcv", S.Ohlcv],
  ["pool_trades", S.TradeList],
  ["liquidity_events", S.LiquidityEvents],
  ["token_info", S.TokenInfo],
  ["token_data", S.TokenData],
  ["top_holders", S.TopHolders],
  ["holders_chart", S.HoldersChart],
  ["top_traders", S.TopTraders],
  ["categories", S.Categories],
  ["wallet_balances", S.WalletBalances],
  ["wallet_pnl", S.WalletPnl],
];

describe("CoinGecko contract: every probed fixture parses with its schema", () => {
  it("covers every saved fixture", () => {
    const files = fs.readdirSync(FIX).filter((f) => f.endsWith(".json") && !f.startsWith("_")).map((f) => f.replace(/\.json$/, ""));
    expect(files.sort()).toEqual(cases.map((c) => c[0]).sort());
  });
  for (const [name, schema] of cases) {
    it(name, () => {
      const raw: unknown = JSON.parse(fs.readFileSync(path.join(FIX, `${name}.json`), "utf8"));
      const r = schema.safeParse(raw);
      if (!r.success) throw new Error(`${name} drifted:\n${JSON.stringify(r.error.issues.slice(0, 5), null, 2)}`);
    });
  }
  it("detects drift: a pool missing its address is rejected", () => {
    const raw = JSON.parse(fs.readFileSync(path.join(FIX, "trending_pools.json"), "utf8")) as { data: Array<{ attributes: Record<string, unknown> }> };
    delete raw.data[0]!.attributes.address;
    expect(S.PoolList.safeParse(raw).success).toBe(false);
  });
  it("detects drift: a trade kind outside buy/sell is rejected", () => {
    const raw = JSON.parse(fs.readFileSync(path.join(FIX, "pool_trades.json"), "utf8")) as { data: Array<{ attributes: Record<string, unknown> }> };
    raw.data[0]!.attributes.kind = "swap";
    expect(S.TradeList.safeParse(raw).success).toBe(false);
  });
});

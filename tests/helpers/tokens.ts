import type { TokenSnap } from "@/shared/types";
import { mulberry32 } from "@/sim/rng";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function fakeAddr(rand: () => number): string {
  let s = "";
  for (let i = 0; i < 44; i++) s += B58[Math.floor(rand() * B58.length)];
  return s;
}

export function token(over: Omit<Partial<TokenSnap>, "volume"> & { volume?: Partial<TokenSnap["volume"]> } = {}): TokenSnap {
  const { volume, ...rest } = over;
  return {
    address: "Tok1111111111111111111111111111111111111111",
    symbol: "TOK",
    name: "Token",
    imageUrl: null,
    pool: { address: "Pool111111111111111111111111111111111111111", dex: "pumpswap", name: "TOK / SOL", createdAt: "2026-12-01T00:00:00Z" },
    liquidityUsd: 100_000,
    fdvUsd: 1_000_000,
    mcapUsd: null,
    priceUsd: 0.001,
    priceChange: { m5: 0, h1: 0, h6: 0, h24: 0 },
    volume: { m5: 100, m15: 300, m30: 600, h1: 1_000, h6: 6_000, h24: 24_000, ...volume },
    txns: { m5: null, h1: { buys: 10, sells: 8 }, h6: null, h24: null },
    ageHours: 200,
    sources: ["trending"],
    info: null,
    history: null,
    ...rest,
  };
}

const CATS = ["ai", "meme", "dog", "cat", "defi", "animal", "pump-fun", "elon", "space-themed"];
/** n deterministic synthetic tokens spanning districts, rings, ghosts. */
export function manyTokens(n: number, seed = 42): TokenSnap[] {
  const r = mulberry32(seed);
  return Array.from({ length: n }, (_, i) => {
    const liq = 10 ** (2.5 + r() * 5.5);
    const h24 = 10 ** (3 + r() * 4);
    const cat = CATS[Math.floor(r() * CATS.length)]!;
    return token({
      address: fakeAddr(r),
      symbol: `T${i}`,
      liquidityUsd: liq,
      fdvUsd: liq * (5 + r() * 50),
      ageHours: r() < 0.3 ? r() * 23 : 24 + r() * 2000,
      volume: { h1: (h24 / 24) * (0.2 + r() * 4), h24 },
      info: r() < 0.1 ? null : {
        categories: [{ id: cat, name: cat }], top10Pct: r() * 90, holders: Math.floor(r() * 9000), mintAuthority: "no", freezeAuthority: "no",
        honeypot: "unknown", gtScore: 50, devHoldingPct: null, launchpad: null, fetchedAt: "2026-12-15T00:00:00Z",
      },
    });
  });
}

/** Wire types shared by server routes, the pure sim, and the client. No runtime code. */

export type Windowed<T> = { m5: T; m15: T; m30: T; h1: T; h6: T; h24: T };
export type BuySell = { buys: number; sells: number } | null;

export type YesNoUnknown = "yes" | "no" | "unknown";

export type TokenInfoLite = {
  categories: Array<{ id: string; name: string }>;
  top10Pct: number | null;
  holders: number | null;
  mintAuthority: YesNoUnknown;
  freezeAuthority: YesNoUnknown;
  honeypot: YesNoUnknown;
  gtScore: number | null;
  devHoldingPct: number | null;
  launchpad: { completed: boolean | null; graduationPct: number | null } | null;
  fetchedAt: string;
};

export type TokenSnap = {
  address: string;
  symbol: string;
  name: string;
  imageUrl: string | null;
  pool: { address: string; dex: string | null; name: string; createdAt: string | null };
  liquidityUsd: number | null;
  fdvUsd: number | null;
  mcapUsd: number | null;
  priceUsd: number | null;
  priceChange: { m5: number | null; h1: number | null; h6: number | null; h24: number | null };
  volume: Windowed<number | null>;
  txns: { m5: BuySell; h1: BuySell; h6: BuySell; h24: BuySell };
  ageHours: number | null;
  sources: string[];
  info: TokenInfoLite | null;
  /** From our own SQLite recorder; null until we have recorded this token. */
  history: { firstSeenAt: string; firstSeenLiq: number | null; peakLiq: number | null } | null;
};

export type TradeLite = { wallet: string; kind: "buy" | "sell"; usd: number | null; ts: string; anomalous: boolean };

export type VillageSnapshot = {
  generatedAt: string;
  network: "solana";
  tokens: TokenSnap[];
  /** recent trades keyed by token address (only for buildings we fetched trades for) */
  trades: Record<string, TradeLite[]>;
  tracking: { since: string | null; snapshots: number; tokens: number };
  budget: { callsThisRefresh: number; peakRpm: number; limitRpm: number; total: number };
  coverage: { tokensWithInfo: number; tokensTotal: number };
  attribution: { text: string; url: string };
};

export type WalletReport = {
  address: string;
  totalValueUsd: number | null;
  /** mints with a positive Solana balance; null when balances are unknown */
  holdings: string[] | null;
  positions: Array<{ address: string; symbol: string; name: string; valueUsd: number | null }> | null;
  realizedPnlUsd: number | null;
  unrealizedPnlUsd: number | null;
  pnl: number | null;
  bestTrades: Array<{ address: string; symbol: string; realizedUsd: number }>;
  worstTrades: Array<{ address: string; symbol: string; realizedUsd: number }>;
};

export type TokenLookup = {
  address: string; name: string; symbol: string;
  priceUsd: number | null; fdvUsd: number | null; marketCapUsd: number | null;
  liquidityUsd: number | null; volumeH24: number | null; topPool: string | null;
};

export type LookupResult =
  | { kind: "token"; token: TokenLookup }
  | { kind: "wallet"; wallet: WalletReport }
  | { kind: "unknown"; address: string };

/**
 * zod schemas derived from the raw fixtures in fixtures/ (captured by scripts/probe.ts).
 * CoinGecko returns most numbers as decimal strings; nullability follows what the fixtures showed.
 * Contract tests (tests/contract) parse every fixture with these, so API drift fails CI.
 */
import { z } from "zod";

const numStr = z.string(); // decimal-as-string, e.g. "1234.56"
const numStrN = z.string().nullable();
const rel = z.object({ data: z.object({ id: z.string(), type: z.string() }) });
const relN = z.object({ data: z.object({ id: z.string(), type: z.string() }).nullable() });

const windows = <T extends z.ZodTypeAny>(t: T) =>
  z.object({ m5: t.optional(), m15: t.optional(), m30: t.optional(), h1: t.optional(), h6: t.optional(), h24: t.optional() });

const txWindow = z.object({
  buys: z.number(),
  sells: z.number(),
  buyers: z.number().nullable().optional(),
  sellers: z.number().nullable().optional(),
});

export const PoolAttributes = z.object({
  address: z.string(),
  name: z.string(),
  pool_created_at: z.string().nullable(),
  base_token_price_usd: numStrN.optional(),
  fdv_usd: numStrN,
  market_cap_usd: numStrN,
  reserve_in_usd: numStrN,
  price_change_percentage: windows(numStrN).optional(),
  transactions: windows(txWindow).optional(),
  volume_usd: windows(numStrN).optional(),
  // category_pools returns a flattened subset
  h24_volume_usd: numStrN.optional(),
  h24_tx_count: z.number().nullable().optional(),
});

export const Pool = z.object({
  id: z.string(),
  type: z.literal("pool"),
  attributes: PoolAttributes,
  relationships: z.object({
    base_token: rel,
    quote_token: rel,
    dex: relN.optional(),
    network: relN.optional(),
  }),
});
export type Pool = z.infer<typeof Pool>;

export const IncludedToken = z.object({
  id: z.string(),
  type: z.literal("token"),
  attributes: z.object({
    address: z.string(),
    name: z.string(),
    symbol: z.string(),
    decimals: z.number().nullable(),
    image_url: z.string().nullable(),
    coingecko_coin_id: z.string().nullable(),
  }),
});
const IncludedOther = z.object({ id: z.string(), type: z.string(), attributes: z.record(z.string(), z.unknown()) });

export const PoolList = z.object({
  data: z.array(Pool),
  included: z.array(z.union([IncludedToken, IncludedOther])).optional(),
});
export type PoolList = z.infer<typeof PoolList>;

export const PoolOne = z.object({
  data: Pool,
  included: z.array(z.union([IncludedToken, IncludedOther])).optional(),
});

export const Ohlcv = z.object({
  data: z.object({
    id: z.string(),
    type: z.string(),
    attributes: z.object({ ohlcv_list: z.array(z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()])) }),
  }),
  meta: z.object({
    base: z.object({ address: z.string(), symbol: z.string(), name: z.string() }),
    quote: z.object({ address: z.string(), symbol: z.string(), name: z.string() }),
  }).optional(),
});

export const Trade = z.object({
  id: z.string(),
  type: z.literal("trade"),
  attributes: z.object({
    block_timestamp: z.string(),
    tx_hash: z.string(),
    tx_from_address: z.string(),
    kind: z.enum(["buy", "sell"]),
    volume_in_usd: numStr,
    from_token_address: z.string(),
    to_token_address: z.string(),
    is_anomalous: z.boolean().optional(),
  }),
});
export type Trade = z.infer<typeof Trade>;
export const TradeList = z.object({ data: z.array(Trade) });

export const LiquidityEvents = z.object({
  data: z.array(z.object({
    id: z.string(),
    attributes: z.object({
      block_timestamp: z.string(),
      tx_hash: z.string(),
      tx_from_address: z.string(),
      kind: z.string(),
      volume_in_usd: numStrN,
      base_token_amount: numStrN,
      quote_token_amount: numStrN,
    }),
  })),
});

const yesNo = z.string().nullable(); // 'yes' | 'no' | null observed

export const TokenInfo = z.object({
  data: z.object({
    id: z.string(),
    type: z.literal("token"),
    attributes: z.object({
      address: z.string(),
      name: z.string(),
      symbol: z.string(),
      image_url: z.string().nullable(),
      websites: z.array(z.string()).nullable().optional(),
      twitter_handle: z.string().nullable().optional(),
      telegram_handle: z.string().nullable().optional(),
      gt_score: z.number().nullable(),
      gt_verified: z.boolean().nullable().optional(),
      categories: z.array(z.string()).nullable(),
      gt_category_ids: z.array(z.string()).nullable(),
      holders: z.object({
        count: z.number().nullable(),
        distribution_percentage: z.object({ top_10: numStrN.optional() }).passthrough().nullable(),
        last_updated: z.string().nullable(),
      }).nullable(),
      mint_authority: yesNo,
      freeze_authority: yesNo,
      is_honeypot: z.union([z.boolean(), z.string()]).nullable(),
      developer_address: z.string().nullable().optional(),
      developer_holding_percentage: numStrN.optional(),
      launchpad_details: z.object({
        graduation_percentage: z.number().nullable(),
        completed: z.boolean().nullable(),
        completed_at: z.string().nullable(),
        migrated_destination_pool_address: z.string().nullable(),
      }).nullable().optional(),
    }),
  }),
});
export type TokenInfo = z.infer<typeof TokenInfo>;

export const TokenData = z.object({
  data: z.object({
    id: z.string(),
    attributes: z.object({
      address: z.string(),
      name: z.string(),
      symbol: z.string(),
      price_usd: numStrN,
      fdv_usd: numStrN,
      market_cap_usd: numStrN,
      total_reserve_in_usd: numStrN,
      volume_usd: z.object({ h24: numStrN }).partial(),
    }),
    relationships: z.object({ top_pools: z.object({ data: z.array(z.object({ id: z.string() })) }) }).optional(),
  }),
  included: z.array(z.object({ id: z.string(), type: z.string(), attributes: z.object({ address: z.string(), name: z.string(), reserve_in_usd: numStrN, volume_usd: z.object({ h24: numStrN }).partial().optional() }).passthrough(), relationships: z.object({ dex: relN.optional() }).passthrough().optional() })).optional(),
});

export const TopHolders = z.object({
  data: z.object({
    attributes: z.object({
      last_updated_at: z.string().nullable(),
      holders: z.array(z.object({
        rank: z.number(),
        address: z.string(),
        label: z.string().nullable(),
        amount: numStrN,
        percentage: numStrN,
        value: numStrN,
      })),
    }),
  }),
});

export const HoldersChart = z.object({
  data: z.object({ attributes: z.object({ token_holders_list: z.array(z.tuple([z.string(), z.number()])) }) }),
});

export const TopTraders = z.object({
  data: z.object({
    attributes: z.object({
      traders: z.array(z.object({
        address: z.string(),
        realized_pnl_usd: numStrN,
        unrealized_pnl_usd: numStrN,
        total_buy_usd: numStrN,
        total_sell_usd: numStrN,
      })),
    }),
  }),
});

export const Categories = z.object({
  data: z.array(z.object({
    id: z.string(),
    type: z.literal("category"),
    attributes: z.object({
      name: z.string(),
      description: z.string().nullable(),
      h24_volume_usd: numStrN,
      reserve_in_usd: numStrN,
      fdv_usd: numStrN,
      h24_tx_count: z.number().nullable(),
      volume_change_percentage: z.object({ h24: numStrN.optional() }).partial(),
    }),
  })),
});
export type Categories = z.infer<typeof Categories>;

export const WalletBalances = z.object({
  data: z.object({
    attributes: z.object({
      wallet_address: z.string(),
      total_value_usd: numStrN,
      balances: z.array(z.object({
        network: z.string(),
        address: z.string(),
        token_type: z.string(),
        name: z.string(),
        symbol: z.string(),
        balance: numStrN,
        value_usd: numStrN,
      })),
    }),
  }),
});

export const WalletPnl = z.object({
  data: z.object({
    attributes: z.object({
      wallet_address: z.string(),
      total_realized_pnl_usd: numStrN,
      total_unrealized_pnl_usd: numStrN,
      token_stats: z.array(z.object({
        network: z.string(),
        address: z.string(),
        symbol: z.string(),
        realized_pnl_usd: numStrN,
        unrealized_pnl_usd: numStrN,
      })),
    }),
  }),
});

/** Parse a CoinGecko decimal string; anything missing or non-finite becomes null (never 0). */
export function num(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

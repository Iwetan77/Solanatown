/**
 * CoinGecko connection settings, verified against docs.coingecko.com (see docs/ENDPOINTS.md).
 * Server-only: never import this from client components.
 */
export type CgTier = "pro" | "demo";

export const CG_BASE: Record<CgTier, string> = {
  pro: "https://pro-api.coingecko.com/api/v3",
  demo: "https://api.coingecko.com/api/v3",
};

export const CG_HEADER: Record<CgTier, string> = {
  pro: "x-cg-pro-api-key",
  demo: "x-cg-demo-api-key",
};

export const NETWORK = "solana";

export function readCgEnv(env: NodeJS.ProcessEnv = process.env): { key: string; tier: CgTier; rpm: number } {
  const key = env.COINGECKO_API_KEY?.trim();
  if (!key) throw new Error("COINGECKO_API_KEY is not set (put it in .env.local)");
  const tier: CgTier = env.COINGECKO_API_TIER === "demo" ? "demo" : "pro";
  const requested = Number(env.COINGECKO_RPM ?? 300);
  const rpm = Math.max(1, Math.min(300, Number.isFinite(requested) ? requested : 300));
  return { key, tier, rpm };
}

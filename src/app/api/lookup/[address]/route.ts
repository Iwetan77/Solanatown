import { isSolanaAddress } from "@/server/detail";
import { TokenBucket } from "@/server/limiter";
import { tokenLookup, walletReport } from "@/server/wallet";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Searches spend at most 30 lookups a minute (≤3 CoinGecko calls each) from the shared 300 rpm budget,
// so visitors searching can never starve the live village refresh.
const g = globalThis as unknown as { __lookupBucket?: TokenBucket };
const bucket = (g.__lookupBucket ??= new TokenBucket(30));

export async function GET(_req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isSolanaAddress(address)) return Response.json({ error: "Not a Solana address" }, { status: 400 });
  if (!bucket.tryTake()) return Response.json({ error: "Search is busy, try again in a few seconds" }, { status: 429, headers: { "Retry-After": "5" } });
  try {
    const token = await tokenLookup(address);
    if (token) return Response.json({ kind: "token", token });
    const wallet = await walletReport(address);
    const empty = wallet.holdings === null && wallet.pnl === null && wallet.totalValueUsd === null;
    return Response.json(empty ? { kind: "unknown", address } : { kind: "wallet", wallet }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return Response.json({ error: "CoinGecko lookup failed, try again" }, { status: 502 });
  }
}

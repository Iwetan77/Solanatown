import { isSolanaAddress } from "@/server/detail";
import { TokenBucket } from "@/server/limiter";
import { walletReport } from "@/server/wallet";

// Shares the search budget (30 lookups a minute) so clicking walkers can never starve the village refresh.
const g = globalThis as unknown as { __lookupBucket?: TokenBucket };
const bucket = (g.__lookupBucket ??= new TokenBucket(30));

export const dynamic = "force-dynamic";
export async function GET(_request: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isSolanaAddress(address)) return Response.json({ error: "Invalid address" }, { status: 400 });
  if (!bucket.tryTake()) return Response.json({ error: "Wallet lookups are busy, try again in a few seconds" }, { status: 429, headers: { "Retry-After": "5" } });
  return Response.json(await walletReport(address), { headers: { "Cache-Control": "private, no-store" } });
}

import { isSolanaAddress } from "@/server/detail";
import { walletReport } from "@/server/wallet";

export const dynamic = "force-dynamic";
export async function GET(_request: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isSolanaAddress(address)) return Response.json({ error: "Invalid address" }, { status: 400 });
  return Response.json(await walletReport(address), { headers: { "Cache-Control": "private, no-store" } });
}

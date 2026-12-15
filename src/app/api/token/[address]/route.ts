import { isSolanaAddress, tokenDetail } from "@/server/detail";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request, ctx: { params: Promise<{ address: string }> }) {
  const { address } = await ctx.params;
  if (!isSolanaAddress(address)) return Response.json({ error: "invalid Solana address" }, { status: 400 });
  const pool = new URL(req.url).searchParams.get("pool") ?? undefined;
  return Response.json(await tokenDetail(address, pool), { headers: { "cache-control": "public, max-age=0, s-maxage=60, stale-while-revalidate=300" } });
}

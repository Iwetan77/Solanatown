import { getSnapshot } from "@/server/snapshot";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const snap = await getSnapshot();
  return Response.json(snap, { headers: { "cache-control": "public, max-age=0, s-maxage=30, stale-while-revalidate=300" } });
}

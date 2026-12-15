import {edition} from "@/server/almanac";

export const dynamic="force-dynamic";
export async function GET(){return Response.json(await edition(),{headers:{"cache-control":"public, max-age=0, s-maxage=300, stale-while-revalidate=900"}});}

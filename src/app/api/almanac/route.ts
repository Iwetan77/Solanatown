import {edition} from "@/server/almanac";

export const dynamic="force-dynamic";
export async function GET(){return Response.json(await edition());}

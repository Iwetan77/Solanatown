import "server-only";
import {facts,observeTown} from "@/almanac/facts";
import {template} from "@/almanac/template";
import {recorder} from "./recorder";
import {getSnapshot} from "./snapshot";

export async function edition(){
  const snapshot=await getSnapshot();
  const rec=await recorder();
  const previous=snapshot.tokens.length?rec.comparison(observeTown(snapshot)):null;
  const report=facts(snapshot,previous,rec.cohortMembers());
  return {facts:report,prose:template(report),source:"template",attribution:snapshot.attribution};
}

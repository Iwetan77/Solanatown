import type {Facts} from "./facts";
import {fmt} from "@/sim/model";
import {GHOST} from "@/sim/config";

const signed=(n:number)=> (n>0?"+":"")+n.toFixed(2);
const movers=(items:Facts["rows"][number]["gainers"])=>items.map(p=>p.symbol+" "+signed(p.change)+"%").join(", ")||"none observed";

export function template(f:Facts) {
  const hot=f.top ? f.top.symbol+" ran at "+f.top.ratio.toFixed(2)+"× its own prior hourly pace." : "Hottest qualifying token unknown.";
  const window=f.from?f.from+" ("+f.priorN+" tokens) to "+f.at:"unknown until a second sample";
  const lines=[
    "SolanaTown daily almanac · "+f.at+" · "+f.n+" Solana tokens",
    hot+" Last hour vs up to 23 prior hours · n="+f.heatN+" with baselines.",
    "Pools under $1 of liquidity reported "+(f.thinVolume===null?"unknown":"$"+fmt(f.thinVolume))+" in 24h volume · n="+f.thinN+".",
    "Ghost Town has "+f.ghosts+" of "+f.knownLiquidity+" pools with known liquidity. Newly ghosted · "+(f.newly??"unknown")+" across "+f.matched+" matched tokens.",
    "Comparison window · "+window+".",
    "District shares of sampled long-tail 24h volume · n="+f.tailN+". Price moves cover 24h.",
    ...f.rows.map(d=>d.name+" · "+(d.share===null?"unknown":d.share.toFixed(2)+"%")+" · change "+(d.delta===null?"unknown":signed(d.delta)+" percentage points")+" · "+d.prices+"/"+d.n+" priced. Gainers · "+(d.prices?movers(d.gainers):"unknown")+". Losers · "+(d.prices?movers(d.losers):"unknown")+"."),
    "Launch survival · "+f.enrolled+" pools tracked since "+(f.tracking??"unknown")+" through "+f.at+". First observed liquidity ≥ $"+GHOST.liquidityFloorUsd+" at or after each mark, grouped by venue.",
    ...f.survival.map(r=>r.launchpad+" · "+r.mark+" · "+(r.rate===null?"unknown":r.alive+"/"+r.n+" ("+(r.rate*100).toFixed(1)+"%)")+" · n="+r.n)
  ];
  return lines.join("\n");
}

// Only a complete recap with exactly the formatted numbers is eligible for reuse.
export function validRecap(prose:string,f:Facts) {
  const required=template(f);
  const numbers=(s:string)=>JSON.stringify((s.match(/[+−-]?\d+(?:\.\d+)?/g)??[]).sort());
  return numbers(prose)===numbers(required)&&required.split("\n").every(line=>prose.includes(line));
}

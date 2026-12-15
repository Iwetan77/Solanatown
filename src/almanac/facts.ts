import {buildModel, DOWNTOWN, GHOST_TOWN} from "@/sim/model";
import {MARKS,survival,type CohortMember} from "@/history/cohort";
import type {VillageSnapshot} from "@/shared/types";

export type Observation = ReturnType<typeof observeTown>;
export function observeTown(snapshot:VillageSnapshot) {
  const {buildings,districts}=buildModel(snapshot.tokens);
  const tail=buildings.filter(b=>!b.ghost&&b.ring!=="center");
  const shareKnown=tail.some(b=>(b.metrics.volumeH24??0)>0);
  const shares:Record<string,number|null>={};
  for(const d of districts) if(d.id!==DOWNTOWN && d.id!==GHOST_TOWN)
    shares[d.id]=shareKnown?d.share*100:null;
  const ghosts:Record<string,boolean>={};
  for(const b of buildings) if(b.metrics.liquidityUsd!==null)ghosts[b.id]=b.ghost;
  return {at:snapshot.generatedAt,shares,ghosts,n:buildings.length};
}

export function facts(snapshot:VillageSnapshot,previous:Observation|null,members:CohortMember[]) {
  const {buildings,districts}=buildModel(snapshot.tokens);
  const now=observeTown(snapshot);
  const matched=Object.keys(now.ghosts).filter(id=>previous?.ghosts[id]!==undefined);
  const newly=matched.filter(id=>now.ghosts[id]&&!previous!.ghosts[id]);
  const rows=districts.filter(d=>d.id!==DOWNTOWN&&d.id!==GHOST_TOWN).map(d=>{
    const start=previous?.shares[d.id],end=now.shares[d.id];
    const prices=buildings.filter(b=>b.district===d.id&&b.metrics.priceChangeH24!==null)
      .map(b=>({symbol:b.symbol,address:b.id,change:b.metrics.priceChangeH24!})).sort((a,b)=>b.change-a.change);
    return {name:d.name,n:d.count,prices:prices.length,share:end??null,
      delta:start==null||end==null?null:end-start,
      gainers:prices.filter(p=>p.change>0).slice(0,3),losers:prices.filter(p=>p.change<0).reverse().slice(0,3)};
  });
  const heat=buildings.filter(b=>b.heatRatio!==null&&!b.ghost).sort((a,b)=>b.heatRatio!-a.heatRatio!);
  const top=heat.find(b=>b.hot);
  const survivalRows=survival(members);
  const thin=buildings.filter(b=>b.metrics.liquidityUsd!==null&&b.metrics.liquidityUsd<1&&b.metrics.volumeH24!==null);
  return {at:now.at,n:now.n,from:previous?.at??null,priorN:previous?.n??null,matched:matched.length,
    newly:matched.length?newly.length:null,ghosts:Object.values(now.ghosts).filter(Boolean).length,knownLiquidity:Object.keys(now.ghosts).length,
    heatN:heat.length,top:top?{symbol:top.symbol,address:top.id,ratio:top.heatRatio!}:null,
    tailN:rows.reduce((n,d)=>n+d.n,0),rows,thinN:thin.length,
    thinVolume:thin.length?thin.reduce((a,b)=>a+b.metrics.volumeH24!,0):null,
    tracking:members.length ? new Date(members.reduce((first,m)=>Math.min(first,m.seenAt), Infinity)).toISOString() : snapshot.tracking.since,enrolled:members.length,
    survival:MARKS.flatMap(({id})=>{
      const due=survivalRows.filter(r=>r.mark===id);
      return due.length?due:[{mark:id,launchpad:"all",n:0,alive:0,rate:null}];
    })};
}
export type Facts=ReturnType<typeof facts>;

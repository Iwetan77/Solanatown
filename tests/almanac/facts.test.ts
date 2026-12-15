import {expect,it} from "vitest";
import {facts,observeTown} from "@/almanac/facts";
import {template,validRecap} from "@/almanac/template";
import {manyTokens,token} from "../helpers/tokens";
import type {VillageSnapshot} from "@/shared/types";
import poolList from "../../fixtures/trending_pools.json";

const pool=poolList.data[0]!.attributes;
const category=manyTokens(1)[0]!.info!;
const tokens=[-4,-2,-6,-7,1,2,3,4].map((n,i)=>token({symbol:"Token"+i,address:String(i),info:category,priceChange:{m5:null,h1:null,h6:null,h24:n},volume:{h1:i===4?6000:1000,h24:i===4?29000:24000}}));
const snap:VillageSnapshot={generatedAt:"2026-12-15T01:00:00Z",network:"solana",tokens:[...tokens,token({address:"thin",liquidityUsd:0.1,volume:{h24:Number(pool.volume_usd.h24)}})],trades:{},tracking:{tokens:9,since:"2026-12-14T00:00:00Z",snapshots:2},coverage:{tokensWithInfo:8,tokensTotal:9},attribution:{url:"",text:""},budget:{callsThisRefresh:0,peakRpm:0,limitRpm:300,total:0}};
const previous=observeTown({...snap,generatedAt:"2026-12-14T01:00:00Z",tokens:[...tokens,token({address:"thin",liquidityUsd:10000})]});
const f=facts(snap,previous,[{pool:"p",token:"t",symbol:"T",t0:0,seenAt:0,launchpad:"venue",results:{"24h":{at:86400000,liq:1000,alive:true}}}]);

it("uses observed transitions, price rankings and measured survival",()=>{
  expect(f.newly).toBe(1);
  expect(f.thinVolume).toBe(Number(pool.volume_usd.h24));
  expect(f.top?.ratio).toBe(6);
  expect(f.rows[0]?.delta).toBeGreaterThan(0);
  expect(f.rows[0]?.losers.map(x=>x.change)).toEqual([-7,-6,-4]);
  expect(f.rows[0]?.gainers.map(x=>x.change)).toEqual([4,3,2]);
  expect(f.survival.find(r=>r.launchpad==="venue")?.rate).toBe(1);
  expect(facts(snap,null,[]).newly).toBeNull();
});
it("includes the measured facts and rejects invented numbers and omissions",()=>{
  const prose=template(f);
  for(const phrase of ["6.00×","Token7 +4.00%","Token3 -7.00%","venue · 24h · 1/1","Newly ghosted · 1","7d · unknown","percentage points",snap.generatedAt,previous.at])expect(prose).toContain(phrase);
  expect(validRecap(prose,f)).toBe(true);
  expect(validRecap(prose+" 333%",f)).toBe(false);
  expect(validRecap(prose.replace("Token7",""),f)).toBe(false);
});

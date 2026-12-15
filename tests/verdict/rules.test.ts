import {it,expect} from "vitest";
import {verdict, band, RULES, type VerdictInput} from "@/verdict/rules";

const missing:VerdictInput={
  symbol:"T",liquidityUsd:null,peakLiquidityUsd:null,top10Pct:null,mintAuthority:"unknown",
  freezeAuthority:"unknown",honeypot:"unknown",ageHours:null,devHoldingPct:null,
  buysH1:null,sellsH1:null,volumeH24:null,gtScore:null,liquidityRemovedUsd24h:null
};
const cases:[string,Partial<VerdictInput>,number][]=[
  ...[9999,10000,49999,50000,249999,250000].map((liquidityUsd,i):[string,Partial<VerdictInput>,number]=>["liquidity",{liquidityUsd},[25,15,15,5,5,0][i]!]),
  ["concentration",{top10Pct:29.99},0],["concentration",{top10Pct:30},5],["concentration",{top10Pct:50},12],["concentration",{top10Pct:70},20],
  ["age",{ageHours:23.99},10],["age",{ageHours:24},4],["age",{ageHours:167.9},4],["age",{ageHours:168},0],
  ["trust",{gtScore:29.99},8],["trust",{gtScore:30},0],["dev",{devHoldingPct:10},8],
  ["liquidityCollapse",{liquidityUsd:3000,peakLiquidityUsd:5000},10],
  ["liquidityCollapse",{liquidityUsd:1000,peakLiquidityUsd:5000},25],
  ["liquidityPulled",{liquidityUsd:10000,liquidityRemovedUsd24h:2000},15],
  ["washRatio",{liquidityUsd:100,volumeH24:5000},10],
  ["sellPressure",{buysH1:0,sellsH1:19},0],["sellPressure",{buysH1:10,sellsH1:20},6],
  ["mint",{mintAuthority:"yes"},20],["freeze",{freezeAuthority:"yes"},15],["honeypot",{honeypot:"yes"},40],
];
it.each(cases)("%s boundary %j", (id,input,points)=>{
  const v=verdict({...missing,...input});
  expect([...v.reasons,...v.passed].find(r=>r.id===id)?.points).toBe(points);
  for(const r of [...v.reasons,...v.passed]) expect(r.text).toMatch(/\d/);
});
it("skips all absent inputs, including missing denominators",()=>{
  const v=verdict({...missing,liquidityRemovedUsd24h:12});
  expect(v.unchecked.map(r=>r.id)).toEqual(Object.keys(RULES));
  expect([...v.reasons,...v.passed]).toEqual([]);
});
it("explains every trigger with its own value and floors the score",()=>{
  const v=verdict({...missing,liquidityUsd:5000,peakLiquidityUsd:25000,top10Pct:71,mintAuthority:"yes",
    freezeAuthority:"yes",honeypot:"yes",ageHours:2,devHoldingPct:12,buysH1:0,sellsH1:21,volumeH24:275000,gtScore:17,liquidityRemovedUsd24h:1250});
  expect(v.score).toBe(0);
  const numbers:Record<string,string>={liquidity:"$5.0K",liquidityCollapse:"80%",concentration:"71%",mint:"1 authority",freeze:"1 authority",honeypot:"1 flag",age:"2 hours",dev:"12%",sellPressure:"21 sells and 0 buys",washRatio:"55x",trust:"17/100",liquidityPulled:"25%"};
  expect(v.reasons).toHaveLength(Object.keys(RULES).length);
  for(const r of v.reasons)expect(r.text).toContain(numbers[r.id]!);
  expect(v.reasons.map(r=>r.text)).toMatchSnapshot();
});
it("uses inclusive band thresholds",()=>expect([24,25,49,50,74,75].map(band)).toEqual(["Condemned","Risky","Risky","Shaky","Shaky","Sturdy"]));

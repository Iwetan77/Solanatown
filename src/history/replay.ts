export type Candle=[number,number,number,number,number,number];
export type Series={id:string;symbol:string;candles:Candle[]};
export const HOUR=3600;
export const HOURS=7*24;

// CoinGecko timestamps the start of a candle. A close is visible only after that hour.
export function frame(candles:Candle[],end:number) {
  const rows=candles.filter(r=>r[0]+HOUR<=end).sort((a,b)=>a[0]-b[0]);
  const latest=rows.at(-1);
  if(!latest||latest[0]!==end-HOUR) return null;
  const prior=rows.filter(r=>r[0]>=end-24*HOUR&&r[0]<latest[0]);
  const total=prior.reduce((s,r)=>s+r[5],0);
  const first=rows[0]![1];
  return {price:latest[4],volume:latest[5],change:first>0?100*(latest[4]/first-1):null,
    baselineN:prior.length, heat:total>0?latest[5]*prior.length/total:null};
}

export function replayHour(hour:number,action:"advance"|number) {
  return Math.min(HOURS,Math.max(1,action==="advance"?hour+1:Math.floor(action)));
}

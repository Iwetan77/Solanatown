import {cg} from "@/server/coingecko";
import {getSnapshot} from "@/server/snapshot";
import {Ohlcv} from "@/server/schemas";
import {buildModel} from "@/sim/model";
import {HOUR,HOURS} from "@/history/replay";

export const dynamic="force-dynamic";
export async function GET(){
  const snap=await getSnapshot();
  const end=Math.floor(Date.parse(snap.generatedAt)/1000/HOUR)*HOUR;
  const sample=buildModel(snap.tokens).buildings.filter(b=>!b.ghost&&b.ring!=="center"&&b.metrics.volumeH24!==null)
    .sort((a,b)=>b.metrics.volumeH24!-a.metrics.volumeH24!).slice(0,60);
  const series=await Promise.all(sample.map(async({id,symbol,poolAddress})=>{
    const url=`/onchain/networks/solana/pools/${poolAddress}/ohlcv/hour?aggregate=1&limit=${HOURS}&currency=usd&before_timestamp=${end}`;
    const result=await cg().get(url,Ohlcv,3600000).catch(()=>null);
    return {id,symbol,candles:result?.data.attributes.ohlcv_list.filter(c=>c[0]>=end-HOURS*HOUR&&c[0]<end)??[]};
  }));
  return Response.json({end,sampledAt:snap.generatedAt,series},{headers:{"cache-control":"public, max-age=0, s-maxage=900, stale-while-revalidate=3600"}});
}

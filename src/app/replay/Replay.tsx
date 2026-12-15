"use client";
import {useEffect,useReducer,useState} from "react";
import {HOUR,HOURS,frame,replayHour,type Series} from "@/history/replay";
import {fmt} from "@/sim/model";
import {isHot} from "@/sim/model";

type ReplayData={end:number;sampledAt:string;series:Series[]};

export default function Replay(){
  const [data,setData]=useState<ReplayData|null>(null);
  const [failed,setFailed]=useState(false);
  const [hour,dispatch]=useReducer(replayHour,HOURS);
  const [playing,setPlaying]=useState(false);
  useEffect(()=>{
    const abort=new AbortController();
    fetch("/api/replay",{signal:abort.signal}).then(r=>{
      if(!r.ok)throw Error();
      return r.json();
    }).then(setData).catch(()=>{if(!abort.signal.aborted)setFailed(true);});
    return ()=>abort.abort();
  },[]);
  useEffect(()=>{
    if(!playing||hour===HOURS)return;
    const id=setTimeout(()=>dispatch("advance"),450);
    return ()=>clearTimeout(id);
  },[playing,hour]);
  if(!data)return <p>{failed?"Price/volume replay · 7 days · n=unknown · unavailable":"Price/volume replay · 7 days · n=unknown · loading…"}</p>;
  const end=data.end-(HOURS-hour)*HOUR;
  const rows=data.series.map(s=>({...s,value:frame(s.candles,end)}));
  const active=playing&&hour<HOURS;
  return <>
    <h1>Price/volume replay <small className="visually-hidden">7 days · n={rows.length}</small></h1>
    <p data-history="replay">7 days · n={rows.length} current long-tail pools by 24h volume at {data.sampledAt} · {rows.filter(r=>r.value).length} with this hour&apos;s candle.</p>
    <p>Height and roof color show the change from each pool&apos;s first observed open. Green is up, red is down. A flame marks at least 3× mean volume over up to 23 previous candles within a day, with at least $2,000 this hour. Grey means unknown.</p>
    <div className="scrub">
      <button className="btn" onClick={()=>{if(hour===HOURS)dispatch(1);setPlaying(!active);}}>{active?"Pause":"Play"}</button>
      <input aria-label="Hour ending" type="range" min={1} max={HOURS} value={hour} onChange={e=>{setPlaying(false);dispatch(+e.target.value);}}/>
      <output>{new Date(end*1000).toUTCString()}</output>
    </div>
    <div className="lots">{rows.map(({id,symbol,value:v})=>{
      const h=v?.change==null?16:28+Math.max(-18,Math.min(18,v.change*.4));
      const color=v?.change==null?"#888":v.change===0?"#bd8531":v.change>0?"#498739":"#bd482e";
      const hot=v&&isHot(v.heat,v.volume);
      const title=[symbol,id,"Close · "+(v?"$"+v.price:"unknown"),"Change · "+(v?.change==null?"unknown":v.change.toFixed(2)+"%"),"Hourly volume · "+(v?"$"+v.volume:"unknown"),"Heat · "+(v?.heat==null?"unknown":v.heat.toFixed(2)+"×")+" · n="+(v?.baselineN??0)].join("\n");
      return <div key={id} tabIndex={0} title={title} aria-label={title}>
        <svg viewBox="0 0 72 72" width="70" aria-hidden="true">
          {hot&&<ellipse cx="36" cy="63" rx="34" ry="8" fill="#ff7027"/>}
          <rect x="16" y={65-h} width="40" height={h} fill={v?"#ffda91":"#ccc"} stroke="#743d1e"/>
          <path d={`M10 ${66-h} L36 ${50-h} L62 ${66-h}Z`} fill={color} stroke="#743d1e"/>
          <rect x="31" y="56" width="10" height="9" fill="#763a1b"/>
          {hot&&<path d="M59 4Q71 18 62 21Q51 23 52 11L57 15Z" fill="#f7491f"/>}
        </svg>
        <b>{symbol}</b><small>{v?"$"+v.price.toPrecision(3):"unknown"}</small>
        <small>Vol {v?"$"+fmt(v.volume):"unknown"}</small>
      </div>;
    })}</div>
  </>;
}

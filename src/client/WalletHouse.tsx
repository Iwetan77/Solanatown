"use client";
import {useEffect,useState,useSyncExternalStore} from "react";
import {isWalletAdapterCompatibleStandardWallet,type WalletAdapterCompatibleStandardWallet} from "@solana/wallet-adapter-base";
import {StandardWalletAdapter} from "@solana/wallet-standard-wallet-adapter-base";
import {getWallets} from "@wallet-standard/app";
import type {VillageScene} from "./scene";
import type {TokenSnap} from "@/shared/types";
import {money} from "@/sim/model";

type Position={address:string;holdings:string[]|null;pnl:number|null};

function subscribe(notify:()=>void){
  const registry=getWallets();
  const off=[registry.on("register",notify),registry.on("unregister",notify)];
  return ()=>off.forEach(stop=>stop());
}
function installed(){return getWallets().get();}

export function WalletHouse({scene,tokens}:{scene:VillageScene|null;tokens:TokenSnap[]|null}){
  const options=useSyncExternalStore(subscribe,installed).filter(isWalletAdapterCompatibleStandardWallet)
    .filter(w=>w.chains.some(c=>c.startsWith("solana:")));
  const [adapter,setAdapter]=useState<StandardWalletAdapter|null>(null);
  const [position,setPosition]=useState<Position|null>(null);
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [failed,setFailed]=useState(false);
  const [address,setAddress]=useState<string|null>(null);
  const current=address===position?.address?position:null;

  async function connect(wallet:WalletAdapterCompatibleStandardWallet){
    const next=new StandardWalletAdapter({wallet});
    setBusy(true);
    setFailed(false);
    try{
      await next.connect();
      if(!next.publicKey) throw Error();
      setAdapter(next);
      setAddress(next.publicKey.toBase58());
      setOpen(false);
    }catch{
      next.destroy();
      setFailed(true);
    }finally{setBusy(false);}
  }

  useEffect(()=>{
    if(!adapter)return;
    adapter.on("connect",key=>{setAddress(key.toBase58());setPosition(null);});
    adapter.on("disconnect",()=>{setAddress(null);setPosition(null);setAdapter(null);});
    return ()=>{adapter.removeAllListeners();adapter.destroy();};
  },[adapter]);

  useEffect(()=>{
    if(!address)return;
    const abort=new AbortController();
    const load=async()=>{
      try{
        const res=await fetch("/api/wallet/"+address,{signal:abort.signal,cache:"no-store"});
        if(!res.ok)throw Error();
        const data:Position=await res.json();
        if(!abort.signal.aborted&&data.address===address)setPosition(data);
      }catch{
        if(!abort.signal.aborted)setPosition({address,holdings:null,pnl:null});
      }
    };
    void load();
    const timer=setInterval(load,90000);
    return ()=>{clearInterval(timer);abort.abort();};
  },[address]);

  useEffect(()=>{
    if(!scene||!address||!tokens)return;
    const pnl=current?.pnl??null;
    scene.setYou(address,current?.holdings??[],pnl===null?null:pnl>0,pnl);
  },[scene,address,current,tokens]);
  useEffect(()=>()=>{
    if(scene)scene.setYou(null,[],null);
  },[scene,address]);

  const matches=tokens?.filter(t=>current?.holdings?.includes(t.address))??[];
  return <div className="wallet">
    {address?<button onClick={()=>void adapter?.disconnect()}>Disconnect</button>:<button onClick={()=>setOpen(!open)} aria-expanded={open}>Connect wallet</button>}
    {open&&!address&&<div className="wallet-panel">
      <strong>Read-only visit</strong>
      <p>Your public address goes to CoinGecko for Solana balances and PnL. No signatures or transactions.</p>
      {options.map(w=><button key={w.name} disabled={busy} onClick={()=>void connect(w)}>{w.name}</button>)}
      {!options.length&&<p>Open Phantom, Backpack or Solflare in this browser to connect.</p>}
      {failed&&<p role="alert">Connection unavailable or cancelled.</p>}
    </div>}
    {address&&<div className="wallet-panel" data-testid="your-house">
      <strong>Your house · {address.slice(0,4)}…{address.slice(-4)}</strong>
      <p>Total Solana PnL · {current?.pnl==null?"unknown":money(current.pnl)}</p>
      {!current?"Checking balances…":!current.holdings?"Holdings unknown":!matches.length?"No reported holdings on this map":<span>Touring {matches.map(t=>t.symbol).join(", ")}</span>}
    </div>}
  </div>;
}

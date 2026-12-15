import {cg} from "@/server/coingecko";
import {isSolanaAddress} from "@/server/detail";
import {WalletBalances,WalletPnl,num} from "@/server/schemas";

export const dynamic="force-dynamic";
export async function GET(_request:Request,{params}:{params:Promise<{address:string}>}){
  const {address}=await params;
  if(!isSolanaAddress(address))return Response.json({error:"Invalid address"},{status:400});
  const root="/onchain/wallets/"+address+"/";
  const [b,p]=await Promise.all([
    cg().get(root+"balances?networks=solana",WalletBalances,60000).catch(()=>null),
    cg().get(root+"pnl?networks=solana",WalletPnl,60000).catch(()=>null)
  ]);
  const balances=b?.data.attributes.wallet_address===address?b.data.attributes.balances:null;
  const pnl=p?.data.attributes.wallet_address===address?p.data.attributes:null;
  const realized=num(pnl?.total_realized_pnl_usd),unrealized=num(pnl?.total_unrealized_pnl_usd);
  const holdings=balances?.filter(t=>t.network==="solana"&&(num(t.balance)??0)>0).map(t=>t.address)??null;
  return Response.json({address,holdings,pnl:realized===null||unrealized===null?null:realized+unrealized},{headers:{"Cache-Control":"private, no-store"}});
}

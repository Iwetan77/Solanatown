import {edition} from "@/server/almanac";
import {Attribution} from "@/client/Attribution";
import Link from "next/link";
import "./almanac.css";

export const dynamic="force-dynamic";

export default async function Almanac(){
  const {prose,facts}=await edition();
  const [header,lead,thin,ghosts,comparison,scope,...rows]=prose.split("\n");
  return <main className="edition">
    <nav><Link href="/">← SolanaTown</Link><a href="/api/almanac">Facts JSON</a><Link href="/embed/almanac">Embed card</Link></nav>
    <h1>The Town Almanac</h1>
    <small>{header}</small>
    <h2>{lead}</h2>
    <p>{thin}</p><p>{ghosts}</p><p>{comparison}</p>
    <h2>District ledger</h2><p>{scope}</p>
    {rows.slice(0,facts.rows.length).map((line,i)=><p key={i} className="entry">{line}</p>)}
    <h2>Launch survival <small>since {facts.tracking??"unknown"} · n={facts.enrolled}</small></h2>
    {rows.slice(facts.rows.length).map((line,i)=><p key={i}>{line}</p>)}
    <Attribution/>
  </main>;
}

import {edition} from "@/server/almanac";
import {Attribution} from "@/client/Attribution";
import "../../almanac/almanac.css";

export const dynamic="force-dynamic";

export default async function Card(){
  const {prose}=await edition();
  const [header,heat,thin,ghosts,window]=prose.split("\n");
  return <article className="edition mini">
    <a href="/almanac" target="_blank" rel="noreferrer">SolanaTown · Daily almanac ↗</a>
    <p>{header}</p><h2>{heat}</h2>
    <p>{thin}</p><p>{ghosts}</p><small>{window}</small>
    <Attribution/>
  </article>;
}

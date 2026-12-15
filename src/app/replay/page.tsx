import Link from "next/link";
import {Attribution} from "@/client/Attribution";
import Replay from "./Replay";
import "../almanac/almanac.css";

export default function Page(){
  return <main className="edition"><Link href="/">← Live village</Link><Replay/><Attribution/></main>;
}

import { buildModel } from "@/sim/model";
import { computeLayout } from "@/sim/layout";
import { manyTokens } from "../tests/helpers/tokens";
import fs from "node:fs";
for (const [name, toks] of [["test", manyTokens(300)], ["live", JSON.parse(fs.readFileSync(process.argv[2]!, "utf8")).tokens]] as const) {
  const m = buildModel(toks as never);
  const L = computeLayout(m.buildings, m.districts);
  console.log(name, "placed", L.buildings.length, "/", m.buildings.length, "fallback", L.buildings.filter(b=>b.ringFallback).length, "gardens", L.gardens.length);
  for (const d of L.districts) {
    const n = L.buildings.filter((b) => b.district === d.id).length;
    console.log(" ", d.name.padEnd(24), "share", (d.share * 100).toFixed(1).padStart(5), "angle%", ((d.a1 - d.a0) / (2 * Math.PI) * 100).toFixed(1).padStart(5), "houses", n);
  }
}

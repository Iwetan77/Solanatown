import { expect, it } from "vitest";
import { VillageSim } from "@/sim/agents";
import { computeLayout, STREET } from "@/sim/layout";
import { buildModel } from "@/sim/model";
import { streetTrip } from "@/sim/streets";
import { manyTokens } from "../helpers/tokens";

it("keeps every ghost on a street even when the entire sample has collapsed", () => {
  const model = buildModel(manyTokens(300).map(t => ({...t, liquidityUsd: 100})));
  const layout = computeLayout(model.buildings, model.districts);
  expect(new Set(layout.buildings.map(b=>b.slot)).size).toBe(300);
  const streets = layout.roads.filter(r=>r.kind==="ghost").map(r=>r.path[0]![1]);
  for (const lot of layout.buildings) {
    const nearest = Math.min(...streets.map(z=>Math.abs(z-lot.z)));
    expect(nearest - lot.footprint).toBeCloseTo(STREET.half + STREET.yard);
    expect(Math.abs(lot.z)+lot.footprint).toBeLessThan(layout.ghostTown!.z1);
  }
});

it("routes buyers and sellers on the street their door faces", () => {
  const model = buildModel(manyTokens(300));
  const layout = computeLayout(model.buildings, model.districts);
  const used = new Set<number>();
  for (const lot of layout.buildings) {
    for (const kind of ["buy","sell"] as const) {
      const trip = streetTrip(lot,layout,"w",kind);
      const fromDoor = kind==="buy" ? [...trip.road].reverse() : trip.road;
      expect(fromDoor[0]).toEqual({x:lot.front[0],z:lot.front[1]});
      const center = fromDoor[1]!;
      expect(Math.hypot(center.x-lot.x,center.z-lot.z)).toBeCloseTo(lot.footprint+STREET.yard+STREET.half);
      const r = Math.hypot(center.x,center.z);
      if (lot.ring !== "ghost") used.add(Math.round(r));
      const error = Math.max(...fromDoor.slice(1).map(p=>Math.abs(lot.ring==="ghost" ? p.z-center.z : Math.hypot(p.x,p.z)-r)));
      expect(error).toBeLessThan(1e-6);
    }
  }
  expect(used.size).toBeGreaterThanOrEqual(6);
});

it("gets around a house in a head-on crossing without passing through it", () => {
  const sim = new VillageSim();
  sim.setObstacles([{x:0,z:0,footprint:1.5}]);
  sim.upsert({id:"w",wallet:"w",building:"b",usd:null,size:1,pnlPositive:null,kind:"you",
    start:{x:-6,z:0},home:{x:0,z:0},exit:{x:0,z:0},route:[{x:6,z:0}]});
  let gap=Infinity;
  const walker = sim.get("w")!;
  for(let i=0;i<200;i++){
    sim.step(1/15);
    const {x,z} = walker.mover.pos;
    gap=Math.min(gap,Math.hypot(x,z)-1.5);
  }
  expect(gap).toBeGreaterThan(.37);
  expect(walker.mover.pos.x).toBeGreaterThan(5.5);
});

it("spreads a selected crowd down the frontage and leaves the doorway clear", () => {
  const sim = new VillageSim();
  const home = {x:0,z:0};
  for (let i=0;i<22;i++) sim.upsert({
    id:String(i),wallet:String(i),building:"elsewhere",kind:"buy",usd:null,size:1,pnlPositive:null,
    start:{x:i-11,z:8},home,exit:{x:20,z:0}
  });
  sim.setFocus("selected",home,6,22,0);
  for (let i=0;i<600;i++) sim.step();
  const xs = sim.villagers.map(v=>v.mover.pos.x);
  expect(Math.max(...xs)-Math.min(...xs)).toBeGreaterThan(11);
  expect(sim.countNear(home,6)).toBeGreaterThanOrEqual(8);
  expect(sim.countNear(home,.5)).toBe(0);
});

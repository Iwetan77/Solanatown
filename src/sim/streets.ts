import { GHOST_RECT, STREET, type Layout, type PlacedBuilding } from "./layout";
import { rngFor } from "./rng";
import type { V2 } from "./agents";

/** Follow the street a house actually faces, in either direction from its front walk. */
export function streetTrip(lot: PlacedBuilding, layout: Layout, wallet: string, kind: "buy" | "sell") {
  const rng = rngFor(wallet);
  const home = {x:lot.front[0], z:lot.front[1]};
  const x = home.x + STREET.half * Math.sin(lot.facing);
  const z = home.z + STREET.half * Math.cos(lot.facing);
  const ghost = lot.ring === "ghost";
  const radius = Math.hypot(x,z);
  const angle = Math.atan2(z,x);
  const district = layout.districts.find(d => d.id === lot.district);
  const turn = 2 * Math.PI;
  const span = district ? district.a1 - district.a0 : turn;
  const offset = district ? (angle - district.a0 + turn) % turn : 0;
  const left = ghost ? x-GHOST_RECT.x0 : radius*offset;
  const right = ghost ? GHOST_RECT.x1-x : radius*(span-offset);
  let sign = rng() < .5 ? -1 : 1;
  if (ghost && (sign > 0 ? right : left) < 8) sign *= -1;
  // Buyers come from a stretch of the same street. Sellers leave for a district boundary.
  let length = 8 + 15 * rng();
  if (kind === "sell" && span < turn-.001) {
    sign = left < right ? -1 : 1;
    length = sign > 0 ? right : left;
  } else if (ghost) {
    const limit = (sign > 0 ? right : left) - 1;
    length = kind === "sell" ? limit : Math.min(limit,length);
  }
  const n = Math.max(1,Math.ceil(length/2.5));
  const road: V2[] = [home];
  for (let i=0; i<=n; i++) {
    const step = sign * length * i/n;
    const a = angle + step/radius;
    road.push(ghost ? {x:x+step,z} : {x:radius*Math.cos(a),z:radius*Math.sin(a)});
  }
  const exit = road.at(-1)!;
  if (kind === "buy") road.reverse();
  // Stagger departures along the first part of the walk to avoid identical spawn positions.
  const firstStep = road[1+Math.floor(rng()*Math.min(3,n))]!;
  const lane = (rng()-.5) * STREET.half;
  const start = kind === "buy" ? exit : {
    x: firstStep.x + Math.sin(lot.facing)*lane,
    z: firstStep.z + Math.cos(lot.facing)*lane,
  };
  return { home, exit, start, road };
}

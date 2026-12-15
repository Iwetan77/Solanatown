/**
 * Deterministic town plan. Districts are angular sectors whose angle ∝ share of sampled 24h volume,
 * split by straight avenues. Concentric ring streets run through every sector; houses stand on
 * evenly spaced plots along both sides of each street, facing it, so the town reads as streets of
 * houses instead of a scatter. Rings are bands of streets: Downtown inside, established in the middle,
 * frontier at the edge. Plot choice is hashed from the token address, and a house keeps its plot
 * across refreshes while that plot is still in its district and ring.
 */
import type { Building, District } from "./model";
import { DOWNTOWN, GHOST_TOWN, OTHER, UNCATEGORIZED } from "./model";
import { rngFor } from "./rng";

export type Vec2 = [number, number];
/** World scale: every ring, Ghost Town and the scenery around them are sized in base units × WORLD. */
export const WORLD = 1.45;
export const RING_RADII = { plaza: 3 * WORLD, center: 13 * WORLD, middle: 32 * WORLD, frontier: 47 * WORLD } as const;
export const GHOST_RECT = { x0: 55 * WORLD, x1: 77 * WORLD, z0: -12 * WORLD, z1: 12 * WORLD } as const;

/** Street geometry, world units. A house's front sits FRONT from the street's centre line. */
export const STREET = { half: 0.8, yard: 0.7, pitch: 4.2, ghostPitch: 3.4, avenueHalf: 0.95 } as const;
const FRONT = STREET.half + STREET.yard;
/** Largest house radius a plot holds; plots are sized for it, so neighbours never touch. */
export const MAX_FOOTPRINT = 1.5;
const MIN_ANGLE = (2 * Math.PI) * 0.045;
const DOWNTOWN_STREET = 10;
const SPOKES = 5;

/** Ring streets: the first is Downtown's edge, one lies on the middle/frontier boundary. */
const RING_STREETS = (() => {
  const step = (RING_RADII.middle - RING_RADII.center) / 3;
  const out: number[] = [];
  for (let r = RING_RADII.center; r + FRONT < RING_RADII.frontier; r += step) out.push(r);
  return out;
})();

export type Band = "downtown" | "middle" | "frontier";
export type PlacedBuilding = {
  id: string; x: number; z: number; footprint: number; district: string; ring: Building["ring"]; ringFallback: boolean;
  /** yaw that turns the door (local +z) toward the street */
  facing: number;
  /** point on the street edge in front of the door (walkway end) */
  front: Vec2;
  /** stable plot id, so a refresh can keep the house where it was */
  slot: string;
};
export type DistrictShape = { id: string; name: string; polygon: Vec2[]; label: Vec2; a0: number; a1: number; share: number };
export type Road = { kind: "main" | "street" | "avenue" | "spoke" | "ghost"; path: Vec2[] };
export type Garden = { x: number; z: number; kind: number; scale: number };
export type Layout = {
  seed: number;
  districts: DistrictShape[];
  buildings: PlacedBuilding[];
  roads: Road[];
  /** empty plots planted as gardens (scenery, not data) */
  gardens: Garden[];
  ghostTown: typeof GHOST_RECT | null;
};

type Row = { key: string; street: number; side: 1 | -1; r: number; band: Band; rank: number; n: number };
type Slot = { key: string; row: Row; a: number };

function districtOrder(d: District): string {
  // stable around-the-circle order: named districts alphabetically, then other, then uncategorized
  if (d.id === OTHER) return "~1";
  if (d.id === UNCATEGORIZED) return "~2";
  return d.id;
}

export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]!, [xj, zj] = poly[j]!;
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function rows(): Row[] {
  const out: Row[] = [];
  const add = (street: number, side: 1 | -1, band: Band, rank: number) => {
    const r = street + side * (FRONT + MAX_FOOTPRINT * 0.8);
    out.push({ key: `${street.toFixed(2)}${side > 0 ? "o" : "i"}`, street, side, r, band, rank, n: Math.floor((2 * Math.PI * r) / STREET.pitch) });
  };
  add(DOWNTOWN_STREET, -1, "downtown", 0);
  add(DOWNTOWN_STREET, 1, "downtown", 1);
  add(RING_STREETS[0]!, -1, "downtown", 2);
  const ranks = { middle: 0, frontier: 0 };
  RING_STREETS.forEach((s, i) => {
    for (const side of [-1, 1] as const) {
      if (i === 0 && side < 0) continue;
      if (side > 0 && s + FRONT + 2 * MAX_FOOTPRINT > RING_RADII.frontier) continue;
      const centre = s + side * (FRONT + MAX_FOOTPRINT);
      const band: Band = centre < RING_RADII.middle ? "middle" : "frontier";
      add(s, side, band, ranks[band]++);
    }
  });
  return out;
}
const ROWS = rows();
const SLOTS: Slot[] = ROWS.flatMap((row) => Array.from({ length: row.n }, (_, k) => ({ key: `${row.key}:${k}`, row, a: -Math.PI + ((k + 0.5) / row.n) * 2 * Math.PI })));
/** plots per radian of sector, per band */
const DENSITY: Record<"middle" | "frontier", number> = {
  middle: ROWS.filter((r) => r.band === "middle").reduce((s, r) => s + r.n, 0) / (2 * Math.PI),
  frontier: ROWS.filter((r) => r.band === "frontier").reduce((s, r) => s + r.n, 0) / (2 * Math.PI),
};
/** Half a house's width along its street (the house body is ±0.72·footprint wide; the footprint
 *  circle also covers the roof corners). */
const HALF_WIDTH = 0.72 * MAX_FOOTPRINT;
/** distance a plot centre keeps from an avenue or spoke centre line */
const CLEAR = STREET.avenueHalf + HALF_WIDTH + 0.2;
const clearance = (r: number) => CLEAR / r;
/** plots an avenue costs a sector in each band: every row loses ~2·CLEAR of its length */
const LOST: Record<"middle" | "frontier", number> = {
  middle: (ROWS.filter((r) => r.band === "middle").length * 2 * CLEAR) / STREET.pitch,
  frontier: (ROWS.filter((r) => r.band === "frontier").length * 2 * CLEAR) / STREET.pitch,
};
const spokeAngle = (j: number) => -Math.PI / 2 + (j + 0.5) * (2 * Math.PI / SPOKES);
/** angle a, measured counter-clockwise from `from`, in [0, 2π) */
const ccw = (a: number, from: number) => { const t = (a - from) % (2 * Math.PI); return t < 0 ? t + 2 * Math.PI : t; };
const near = (a: number, b: number) => Math.min(ccw(a, b), ccw(b, a));

function sectorWidths(live: District[], count: Map<string, { middle: number; frontier: number }>): number[] {
  // A sector is at least as wide as the plots its own houses need; the rest is shared by volume.
  const need = live.map((d) => {
    const c = count.get(d.id) ?? { middle: 0, frontier: 0 };
    const band = (k: "middle" | "frontier") => (c[k] ? (c[k] * 1.04 + 1 + LOST[k]) / DENSITY[k] : 0);
    return Math.max(band("middle"), band("frontier"));
  });
  const want = live.map((d) => Math.max(MIN_ANGLE, d.share * 2 * Math.PI));
  const fixed = new Set<number>();
  for (;;) {
    const room = 2 * Math.PI - [...fixed].reduce((s, i) => s + need[i]!, 0);
    if (room <= 0) { const k = (2 * Math.PI) / need.reduce((s, n) => s + n, 0); return need.map((n) => n * k); }
    const free = live.map((_, i) => i).filter((i) => !fixed.has(i));
    const scale = room / (free.reduce((s, i) => s + want[i]!, 0) || 1);
    const short = free.filter((i) => want[i]! * scale < need[i]!);
    if (!short.length) return live.map((_, i) => (fixed.has(i) ? need[i]! : want[i]! * scale));
    for (const i of short) fixed.add(i);
  }
}

export type PreviousSpots = ReadonlyMap<string, { x: number; z: number; district: string; slot?: string }>;

/**
 * @param previous where each house stood in the last layout. A house keeps its plot while the plot
 *   is still in its district and ring, so a refresh doesn't reshuffle the town. Only new or
 *   displaced houses get a fresh plot.
 */
export function computeLayout(buildings: Building[], districts: District[], seed = 7, previous?: PreviousSpots): Layout {
  const live = districts.filter((d) => d.id !== GHOST_TOWN && d.id !== DOWNTOWN).sort((a, b) => districtOrder(a).localeCompare(districtOrder(b)));
  const count = new Map<string, { middle: number; frontier: number }>();
  for (const b of buildings) {
    if (b.ghost || b.district === DOWNTOWN) continue;
    const c = count.get(b.district) ?? { middle: 0, frontier: 0 };
    c[b.ring === "frontier" ? "frontier" : "middle"]++;
    count.set(b.district, c);
  }
  const widths = live.length ? sectorWidths(live, count) : [];
  const starts: number[] = [];
  let acc = -Math.PI / 2;
  for (const w of widths) { starts.push(acc); acc += w; }

  const arc = (a0: number, a1: number, r: number): Vec2[] => {
    const steps = Math.max(8, Math.ceil((a1 - a0) * 24));
    return Array.from({ length: steps + 1 }, (_, s) => { const a = a0 + ((a1 - a0) * s) / steps; return [Math.cos(a) * r, Math.sin(a) * r] as Vec2; });
  };
  const shapes: DistrictShape[] = live.map((d, i) => {
    const a0 = starts[i]!, a1 = a0 + widths[i]!, mid = (a0 + a1) / 2;
    const lr = (RING_RADII.middle + RING_RADII.frontier) / 2;
    const polygon = [...arc(a0, a1, RING_RADII.frontier), ...arc(a0, a1, RING_RADII.center).reverse()];
    return { id: d.id, name: d.name, polygon, label: [Math.cos(mid) * lr, Math.sin(mid) * lr], a0, a1, share: d.share };
  });
  const dt = districts.find((d) => d.id === DOWNTOWN);
  if (dt) shapes.push({ id: DOWNTOWN, name: dt.name, polygon: arc(0, 2 * Math.PI, RING_RADII.center).slice(0, -1), label: [0, -RING_RADII.plaza - 2], a0: 0, a1: 2 * Math.PI, share: 0 });

  // Which plots belong to which district + band (avenues and spokes keep clear of houses).
  const region = new Map<string, Slot[]>();
  const regionOf = new Map<string, string>();
  const push = (k: string, s: Slot) => { const l = region.get(k); if (l) l.push(s); else region.set(k, [s]); regionOf.set(s.key, k); };
  for (const s of SLOTS) {
    const c = clearance(s.row.r);
    if (s.row.band === "downtown") {
      let ok = true;
      for (let j = 0; j < SPOKES; j++) if (near(s.a, spokeAngle(j)) < c) ok = false;
      if (ok) push(`${DOWNTOWN}|downtown`, s);
      continue;
    }
    for (let i = 0; i < live.length; i++) {
      const u = ccw(s.a, starts[i]!);
      if (u >= c && u <= widths[i]! - c) { push(`${live[i]!.id}|${s.row.band}`, s); break; }
    }
  }
  const sectorIndex = new Map(live.map((d, i) => [d.id, i]));
  const fraction = (s: Slot, district: string) => {
    const i = sectorIndex.get(district);
    return i === undefined ? 0.5 : ccw(s.a, starts[i]!) / widths[i]!;
  };

  const taken = new Set<string>();
  const placed: PlacedBuilding[] = [];
  const atSlot = (b: Building, s: Slot, district: string, ringFallback: boolean): PlacedBuilding => {
    const f = Math.min(b.footprint, MAX_FOOTPRINT);
    const r = s.row.street + s.row.side * (FRONT + f);
    const edge = s.row.street + s.row.side * STREET.half;
    taken.add(s.key);
    return {
      id: b.id, x: Math.cos(s.a) * r, z: Math.sin(s.a) * r, footprint: f, district, ring: district === DOWNTOWN ? "center" : b.ring, ringFallback,
      facing: s.row.side > 0 ? -Math.PI / 2 - s.a : Math.PI / 2 - s.a,
      front: [Math.cos(s.a) * edge, Math.sin(s.a) * edge], slot: s.key,
    };
  };
  const bandOf = (b: Building): Band => (b.district === DOWNTOWN ? "downtown" : b.ring === "frontier" ? "frontier" : "middle");

  // Ghost Town: three short streets running east-west through its yard; `a` holds the plot's x.
  const ghostSlots: Slot[] = [];
  const ghostStreets = [-11.5, 0, 11.5];
  for (const sz of ghostStreets) for (const side of [-1, 1] as const) {
    const row: Row = { key: `g${sz}${side > 0 ? "o" : "i"}`, street: sz, side, r: 0, band: "middle", rank: 0, n: 0 };
    for (let x = GHOST_RECT.x0 + 2.2, k = 0; x < GHOST_RECT.x1 - 1.8; x += STREET.ghostPitch, k++) ghostSlots.push({ key: `${row.key}:${k}`, row, a: x });
  }
  const ghostKeys = new Set(ghostSlots.map((s) => s.key));
  const ghostAt = (b: Building, s: Slot): PlacedBuilding => {
    const f = Math.min(b.footprint, (STREET.ghostPitch - 0.3) / 2);
    taken.add(s.key);
    return {
      id: b.id, x: s.a, z: s.row.street + s.row.side * (FRONT + f), footprint: f, district: GHOST_TOWN, ring: "ghost", ringFallback: false,
      facing: s.row.side > 0 ? Math.PI : 0, front: [s.a, s.row.street + s.row.side * STREET.half], slot: s.key,
    };
  };

  // big houses claim plots first; ties broken by address so the order is stable
  const order = [...buildings].sort((a, b) => b.footprint - a.footprint || (a.id < b.id ? -1 : 1));
  const slotByKey = new Map([...SLOTS, ...ghostSlots].map((s) => [s.key, s]));

  // Pass 1: houses keep the plot they had, if it is still in their district and ring.
  const kept = new Set<string>();
  if (previous) for (const b of order) {
    const prev = previous.get(b.id);
    if (!prev?.slot || taken.has(prev.slot)) continue;
    const s = slotByKey.get(prev.slot);
    if (!s) continue;
    if (b.ghost) {
      if (prev.district !== GHOST_TOWN || !ghostKeys.has(s.key)) continue;
      placed.push(ghostAt(b, s)); kept.add(b.id); continue;
    }
    if (prev.district !== b.district || regionOf.get(s.key) !== `${b.district}|${bandOf(b)}`) continue;
    placed.push(atSlot(b, s, b.district, false)); kept.add(b.id);
  }

  // Pass 2: everyone else takes a plot from a hashed preference list (inner streets and the middle
  // of the district first, with per-house jitter, so one new house displaces almost nobody).
  for (const b of order) {
    if (kept.has(b.id)) continue;
    const rng = rngFor(b.id, seed);
    if (b.ghost) {
      const pick = ghostSlots.map((s) => ({ s, k: Math.abs(s.row.street) * 0.04 + rng() })).sort((p, q) => p.k - q.k).find((p) => !taken.has(p.s.key));
      placed.push(pick ? ghostAt(b, pick.s) : ghostOverflow(b, placed, rng));
      continue;
    }
    const band = bandOf(b);
    const tries: Array<[string, boolean]> = [[`${b.district}|${band}`, false]];
    if (band !== "downtown") tries.push([`${b.district}|${band === "middle" ? "frontier" : "middle"}`, true]);
    let done = false;
    for (const [k, fallback] of tries) {
      const list = region.get(k);
      if (!list) continue;
      const pick = list
        .map((s) => ({ s, k: s.row.rank * 0.45 + Math.abs(fraction(s, b.district) - 0.5) * 1.6 + rng() * 1.2 }))
        .sort((p, q) => p.k - q.k)
        .find((p) => !taken.has(p.s.key));
      if (pick) { placed.push(atSlot(b, pick.s, b.district, fallback)); done = true; break; }
    }
    if (!done) {
      // Sectors are sized to fit, so this only happens if the whole town is full: any free plot.
      const free = SLOTS.find((s) => s.row.band !== "downtown" && !taken.has(s.key) && regionOf.has(s.key));
      if (free) placed.push(atSlot(b, free, regionOf.get(free.key)!.split("|")[0]!, true));
    }
  }

  const roads: Road[] = [];
  const circle = (r: number) => arc(0, 2 * Math.PI, r);
  roads.push({ kind: "main", path: circle(RING_STREETS[0]!) });
  for (const s of RING_STREETS.slice(1)) roads.push({ kind: Math.abs(s - RING_RADII.middle) < 0.5 ? "main" : "street", path: circle(s) });
  roads.push({ kind: "street", path: circle(DOWNTOWN_STREET) });
  for (let j = 0; j < SPOKES; j++) {
    const a = spokeAngle(j);
    roads.push({ kind: "spoke", path: [[Math.cos(a) * RING_RADII.plaza, Math.sin(a) * RING_RADII.plaza], [Math.cos(a) * RING_STREETS[0]!, Math.sin(a) * RING_STREETS[0]!]] });
  }
  for (let i = 0; i < live.length; i++) {
    const a = starts[i]!;
    roads.push({ kind: "avenue", path: [[Math.cos(a) * RING_RADII.center, Math.sin(a) * RING_RADII.center], [Math.cos(a) * RING_RADII.frontier, Math.sin(a) * RING_RADII.frontier]] });
  }
  if (buildings.some((b) => b.ghost)) for (const sz of ghostStreets) roads.push({ kind: "ghost", path: [[GHOST_RECT.x0 + 0.5, sz], [GHOST_RECT.x1 - 0.5, sz]] });

  // Gardens on about half of the empty plots, so open land reads as yards, not gaps.
  const gardens: Garden[] = [];
  for (const s of SLOTS) {
    if (taken.has(s.key) || !regionOf.has(s.key)) continue;
    const g = rngFor(s.key, seed + 1);
    if (g() > 0.55) continue;
    const r = s.row.street + s.row.side * (FRONT + 1.1);
    gardens.push({ x: Math.cos(s.a) * r, z: Math.sin(s.a) * r, kind: Math.floor(g() * 3), scale: 0.75 + g() * 0.5 });
  }

  placed.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { seed, districts: shapes, buildings: placed, roads, gardens, ghostTown: buildings.some((b) => b.ghost) ? GHOST_RECT : null };
}

/** More ghosts than Ghost Town plots: a seeded free spot in its yard. */
function ghostOverflow(b: Building, placed: PlacedBuilding[], rng: () => number): PlacedBuilding {
  let f = Math.min(b.footprint, 1);
  for (;;) {
    for (let k = 0; k < 400; k++) {
      const x = GHOST_RECT.x0 + f + rng() * (GHOST_RECT.x1 - GHOST_RECT.x0 - 2 * f);
      const z = GHOST_RECT.z0 + f + rng() * (GHOST_RECT.z1 - GHOST_RECT.z0 - 2 * f);
      if (placed.every((p) => Math.hypot(p.x - x, p.z - z) >= p.footprint + f)) {
        return { id: b.id, x, z, footprint: f, district: GHOST_TOWN, ring: "ghost", ringFallback: false, facing: rng() * Math.PI * 2, front: [x, z], slot: `gx:${b.id}` };
      }
    }
    f *= 0.8;
  }
}

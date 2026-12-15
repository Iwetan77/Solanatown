/**
 * Deterministic seeded layout. Districts are angular sectors whose angle ∝ share of sampled 24h volume
 * (sector area ∝ angle), with noise-warped borders shared between neighbours so they tile the disc.
 * Rings are radial bands. Building positions come from candidates hashed from the token address, so the
 * same input gives the same layout, and a new snapshot only moves buildings whose candidates collide.
 */
import type { Building, District } from "./model";
import { DOWNTOWN, GHOST_TOWN, OTHER, UNCATEGORIZED } from "./model";
import { makeNoise2D } from "./noise";
import { rngFor } from "./rng";

export type Vec2 = [number, number];
/** World scale: every ring, Ghost Town and the scenery around them are sized in base units × WORLD. */
export const WORLD = 1.45;
export const RING_RADII = { plaza: 3 * WORLD, center: 13 * WORLD, middle: 32 * WORLD, frontier: 47 * WORLD } as const;
export const GHOST_RECT = { x0: 55 * WORLD, x1: 77 * WORLD, z0: -12 * WORLD, z1: 12 * WORLD } as const;
/** Clear ground between neighbouring houses, so walkers stay visible between them. */
const GAP = 1.1;
const MIN_ANGLE = (2 * Math.PI) * 0.045;
const WARP_AMP = 0.07; // radians

export type PlacedBuilding = { id: string; x: number; z: number; footprint: number; district: string; ring: Building["ring"]; ringFallback: boolean };
export type DistrictShape = { id: string; name: string; polygon: Vec2[]; label: Vec2; a0: number; a1: number; share: number };
export type Layout = {
  seed: number;
  districts: DistrictShape[];
  buildings: PlacedBuilding[];
  roads: Vec2[][];
  ghostTown: typeof GHOST_RECT | null;
};

const RING_BAND: Record<"middle" | "frontier", [number, number]> = {
  middle: [RING_RADII.center, RING_RADII.middle],
  frontier: [RING_RADII.middle, RING_RADII.frontier],
};

function districtOrder(d: District): string {
  // stable around-the-circle order: named districts alphabetically, then other, then uncategorized
  if (d.id === OTHER) return "~1";
  if (d.id === UNCATEGORIZED) return "~2";
  return d.id;
}

/** Boundary angle k at radius r (shared by the two districts on either side). */
function boundaryFn(starts: number[], seed: number, widths: number[]) {
  const noise = makeNoise2D(seed);
  const n = starts.length;
  return (k: number, r: number): number => {
    const i = ((k % n) + n) % n;
    const base = starts[i]! + (k >= n ? 2 * Math.PI : 0);
    const wl = widths[(i - 1 + n) % n]!, wr = widths[i]!;
    const amp = Math.min(WARP_AMP, 0.22 * Math.min(wl, wr));
    const fadeIn = Math.min(1, (r - RING_RADII.center) / 6); // borders meet cleanly at downtown's edge
    return base + noise(i * 3.7 + 0.5, r * 0.07) * amp * Math.max(0, fadeIn);
  };
}

export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]!, [xj, zj] = poly[j]!;
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function circleInPolygon(x: number, z: number, r: number, poly: Vec2[]): boolean {
  if (!pointInPolygon([x, z], poly)) return false;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    if (!pointInPolygon([x + Math.cos(a) * r, z + Math.sin(a) * r], poly)) return false;
  }
  return true;
}

export type PreviousSpots = ReadonlyMap<string, { x: number; z: number; district: string }>;

/**
 * @param previous where each house stood in the last layout. A house keeps that spot while it is
 *   still valid (same district, inside its sector and ring band, no overlap), so a refresh doesn't
 *   reshuffle the town. Only new or displaced houses get a fresh seeded spot.
 */
export function computeLayout(buildings: Building[], districts: District[], seed = 7, previous?: PreviousSpots): Layout {
  const live = districts.filter((d) => d.id !== GHOST_TOWN && d.id !== DOWNTOWN).sort((a, b) => districtOrder(a).localeCompare(districtOrder(b)));
  // A sector is at least as wide as the room its own houses need (random packing fills ~30% of
  // an area), so a district with many low-volume tokens is never crowded out of the map.
  const need = new Map<string, number>();
  for (const b of buildings) if (!b.ghost) need.set(b.district, (need.get(b.district) ?? 0) + Math.PI * (b.footprint + GAP / 2) ** 2 / 0.3);
  const bandArea = (RING_RADII.frontier ** 2 - RING_RADII.center ** 2) / 2;
  const raw = live.map((d) => Math.max(MIN_ANGLE, d.share * 2 * Math.PI, (need.get(d.id) ?? 0) / bandArea));
  const scale = (2 * Math.PI) / (raw.reduce((s, a) => s + a, 0) || 1);
  const widths = raw.map((a) => a * scale);
  const starts: number[] = [];
  let acc = -Math.PI / 2;
  for (const w of widths) { starts.push(acc); acc += w; }
  const B = boundaryFn(starts.length ? starts : [0], seed, widths.length ? widths : [2 * Math.PI]);

  const sectorPoly = (i: number, r0: number, r1: number): Vec2[] => {
    const pts: Vec2[] = [];
    const steps = 14;
    for (let s = 0; s <= steps; s++) { const r = r0 + ((r1 - r0) * s) / steps; const a = B(i, r); pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
    const aOut0 = B(i, r1), aOut1 = B(i + 1, r1);
    for (let s = 1; s < 24; s++) { const a = aOut0 + ((aOut1 - aOut0) * s) / 24; pts.push([Math.cos(a) * r1, Math.sin(a) * r1]); }
    for (let s = steps; s >= 0; s--) { const r = r0 + ((r1 - r0) * s) / steps; const a = B(i + 1, r); pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
    const aIn0 = B(i + 1, r0), aIn1 = B(i, r0);
    for (let s = 1; s < 8; s++) { const a = aIn0 + ((aIn1 - aIn0) * s) / 8; pts.push([Math.cos(a) * r0, Math.sin(a) * r0]); }
    return pts;
  };

  const shapes: DistrictShape[] = live.map((d, i) => {
    const mid = starts[i]! + widths[i]! / 2;
    const lr = (RING_RADII.middle + RING_RADII.frontier) / 2;
    return { id: d.id, name: d.name, polygon: sectorPoly(i, RING_RADII.center, RING_RADII.frontier), label: [Math.cos(mid) * lr, Math.sin(mid) * lr], a0: starts[i]!, a1: starts[i]! + widths[i]!, share: d.share };
  });
  const idx = new Map(live.map((d, i) => [d.id, i]));
  const downtownPoly: Vec2[] = Array.from({ length: 48 }, (_, k) => { const a = (k / 48) * Math.PI * 2; return [Math.cos(a) * RING_RADII.center, Math.sin(a) * RING_RADII.center] as Vec2; });
  const dt = districts.find((d) => d.id === DOWNTOWN);
  if (dt) shapes.push({ id: DOWNTOWN, name: dt.name, polygon: downtownPoly, label: [0, -RING_RADII.plaza - 2], a0: 0, a1: 2 * Math.PI, share: 0 });

  const placed: PlacedBuilding[] = [];
  // spatial hash: candidates only check buildings in nearby cells (max footprint ≈ 1.6)
  const CELL = 4;
  const cells = new Map<number, PlacedBuilding[]>();
  const ck = (cx: number, cz: number) => (cx + 512) * 1024 + (cz + 512);
  const add = (p: PlacedBuilding) => {
    placed.push(p);
    const k = ck(Math.floor(p.x / CELL), Math.floor(p.z / CELL));
    const c = cells.get(k);
    if (c) c.push(p); else cells.set(k, [p]);
  };
  const collides = (x: number, z: number, f: number) => {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const c = cells.get(ck(cx + dx, cz + dz));
      if (!c) continue;
      for (const p of c) { const ddx = p.x - x, ddz = p.z - z, m = p.footprint + f + GAP; if (ddx * ddx + ddz * ddz < m * m) return true; }
    }
    return false;
  };
  const ghostRect: Vec2[] = [[GHOST_RECT.x0, GHOST_RECT.z0], [GHOST_RECT.x1, GHOST_RECT.z0], [GHOST_RECT.x1, GHOST_RECT.z1], [GHOST_RECT.x0, GHOST_RECT.z1]];

  // big buildings first claim space; ties broken by address so order is stable
  const order = [...buildings].sort((a, b) => b.footprint - a.footprint || (a.id < b.id ? -1 : 1));

  // Pass 1: houses that were already on the map keep their spot if it is still valid.
  const kept = new Set<string>();
  if (previous) for (const b of order) {
    const prev = previous.get(b.id);
    const district = b.ghost ? GHOST_TOWN : b.district;
    if (!prev || prev.district !== district) continue;
    const di = idx.get(district);
    const poly = b.ghost ? ghostRect : district === DOWNTOWN ? downtownPoly : di === undefined ? null : shapes[di]!.polygon;
    if (!poly) continue;
    const ring: Building["ring"] = b.ghost ? "ghost" : district === DOWNTOWN ? "center" : b.ring;
    if (!b.ghost && district !== DOWNTOWN) {
      const [r0, r1] = RING_BAND[ring === "frontier" ? "frontier" : "middle"];
      const r = Math.hypot(prev.x, prev.z);
      if (r < r0 || r > r1) continue; // e.g. aged out of the frontier: move to the right band
    }
    for (let f = b.footprint; f > 0.2; f *= 0.75) {
      if (!collides(prev.x, prev.z, f) && circleInPolygon(prev.x, prev.z, f, poly)) {
        add({ id: b.id, x: prev.x, z: prev.z, footprint: f, district, ring, ringFallback: false });
        kept.add(b.id);
        break;
      }
    }
  }

  // Pass 2: everyone else gets a seeded spot.
  for (const b of order) {
    if (kept.has(b.id)) continue;
    const rng = rngFor(b.id, seed);
    let done = false;
    if (b.ghost) {
      for (let f = b.footprint; !done && f > 0.2; f *= 0.75) {
        for (let k = 0; k < 300 && !done; k++) {
          const x = GHOST_RECT.x0 + f + rng() * (GHOST_RECT.x1 - GHOST_RECT.x0 - 2 * f);
          const z = GHOST_RECT.z0 + f + rng() * (GHOST_RECT.z1 - GHOST_RECT.z0 - 2 * f);
          if (!collides(x, z, f) && circleInPolygon(x, z, f, ghostRect)) { add({ id: b.id, x, z, footprint: f, district: GHOST_TOWN, ring: "ghost", ringFallback: false }); done = true; }
        }
      }
      continue;
    }
    if (b.district === DOWNTOWN) {
      for (let f = b.footprint; !done && f > 0.2; f *= 0.75) {
        for (let k = 0; k < 400 && !done; k++) {
          const r = Math.sqrt((RING_RADII.plaza + f) ** 2 + rng() * ((RING_RADII.center - f) ** 2 - (RING_RADII.plaza + f) ** 2));
          const a = rng() * Math.PI * 2;
          const x = Math.cos(a) * r, z = Math.sin(a) * r;
          if (!collides(x, z, f) && circleInPolygon(x, z, f, downtownPoly)) { add({ id: b.id, x, z, footprint: f, district: DOWNTOWN, ring: "center", ringFallback: false }); done = true; }
        }
      }
      continue;
    }
    const di = idx.get(b.district);
    if (di === undefined) continue;
    const poly = shapes[di]!.polygon;
    const tryBand = (r0: number, r1: number, f: number, tries: number): boolean => {
      for (let k = 0; k < tries; k++) {
        const r = Math.sqrt(r0 * r0 + rng() * (r1 * r1 - r0 * r0));
        const lo = B(di, r), hi = B(di + 1, r);
        const a = lo + rng() * (hi - lo);
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (!collides(x, z, f) && circleInPolygon(x, z, f, poly)) {
          add({ id: b.id, x, z, footprint: f, district: b.district, ring: b.ring, ringFallback: r0 <= RING_RADII.center + f && r1 >= RING_RADII.frontier - f });
          return true;
        }
      }
      return false;
    };
    const [r0, r1] = RING_BAND[b.ring === "frontier" ? "frontier" : "middle"];
    for (let f = b.footprint; !done && f > 0.2; f *= 0.75) {
      done = tryBand(r0 + f, r1 - f, f, 250) || tryBand(RING_RADII.center + f, RING_RADII.frontier - f, f, 250);
    }
    for (let f = 0.25; !done && f > 0.05; f *= 0.75) done = tryBand(RING_RADII.center + f, RING_RADII.frontier - f, f, 2000);
  }

  const roads: Vec2[][] = [];
  for (const r of [RING_RADII.center, RING_RADII.middle]) {
    const ring: Vec2[] = [];
    for (let s = 0; s <= 96; s++) { const a = (s / 96) * Math.PI * 2; ring.push([Math.cos(a) * r, Math.sin(a) * r]); }
    roads.push(ring);
  }
  for (let i = 0; i < live.length; i++) {
    const line: Vec2[] = [];
    for (let s = 0; s <= 16; s++) { const r = RING_RADII.center + ((RING_RADII.frontier - RING_RADII.center) * s) / 16; const a = B(i, r); line.push([Math.cos(a) * r, Math.sin(a) * r]); }
    roads.push(line);
  }

  placed.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { seed, districts: shapes, buildings: placed, roads, ghostTown: buildings.some((b) => b.ghost) ? GHOST_RECT : null };
}

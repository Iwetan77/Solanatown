/**
 * Autonomous agents after Shiffman's *The Nature of Code*: movers with position/velocity/acceleration,
 * max speed and max force, steering = desired − velocity. Seek, arrive, flee, noise wander, flocking
 * (separate/align/cohere) and path following. Pure, seeded, fixed timestep. No three.js.
 */
import { makeNoise2D } from "./noise";
import { mulberry32 } from "./rng";

export type V2 = { x: number; z: number };
/** Math.hypot is several times slower than sqrt in V8; this runs in the per-step hot loops */
const hyp = (a: number, b: number) => Math.sqrt(a * a + b * b);
const v = (x = 0, z = 0): V2 => ({ x, z });
const len = (a: V2) => hyp(a.x, a.z);
const sub = (a: V2, b: V2): V2 => ({ x: a.x - b.x, z: a.z - b.z });
const setMag = (a: V2, m: number): V2 => { const l = len(a); return l > 1e-9 ? { x: (a.x / l) * m, z: (a.z / l) * m } : v(); };
const limit = (a: V2, m: number): V2 => (len(a) > m ? setMag(a, m) : a);

export class Mover {
  pos: V2;
  vel: V2 = v();
  acc: V2 = v();
  constructor(x: number, z: number, public maxSpeed = 3, public maxForce = 6, public mass = 1) {
    this.pos = v(x, z);
  }
  applyForce(f: V2): void {
    this.acc.x += f.x / this.mass;
    this.acc.z += f.z / this.mass;
  }
  update(dt: number): void {
    this.vel = limit({ x: this.vel.x + this.acc.x * dt, z: this.vel.z + this.acc.z * dt }, this.maxSpeed);
    this.pos = { x: this.pos.x + this.vel.x * dt, z: this.pos.z + this.vel.z * dt };
    this.acc = v();
  }
  speed(): number {
    return len(this.vel);
  }
}

/** steering toward a target at full speed */
export function seek(m: Mover, target: V2, weight = 1): V2 {
  const desired = setMag(sub(target, m.pos), m.maxSpeed);
  return limit({ x: (desired.x - m.vel.x) * weight, z: (desired.z - m.vel.z) * weight }, m.maxForce * weight);
}

/** seek that slows inside slowRadius and stops at the target */
export function arrive(m: Mover, target: V2, slowRadius = 4): V2 {
  const off = sub(target, m.pos);
  const d = len(off);
  const speed = d < slowRadius ? m.maxSpeed * (d / slowRadius) : m.maxSpeed;
  const desired = setMag(off, speed);
  return limit({ x: desired.x - m.vel.x, z: desired.z - m.vel.z }, m.maxForce);
}

/** steer away from a point (only within panicRadius) */
export function flee(m: Mover, from: V2, panicRadius = Infinity): V2 {
  const off = sub(m.pos, from);
  if (len(off) > panicRadius) return v();
  const desired = setMag(off, m.maxSpeed);
  return limit({ x: desired.x - m.vel.x, z: desired.z - m.vel.z }, m.maxForce);
}

/** Perlin-noise wander: heading drifts smoothly with noise(t, id) */
export function wander(m: Mover, noise: (x: number, y: number) => number, t: number, id: number, strength = 0.6): V2 {
  const a = noise(t * 0.25, id * 9.13) * Math.PI * 2;
  const desired = { x: Math.cos(a) * m.maxSpeed * strength, z: Math.sin(a) * m.maxSpeed * strength };
  return limit({ x: desired.x - m.vel.x, z: desired.z - m.vel.z }, m.maxForce * 0.5);
}

export function separate(m: Mover, others: Mover[], desiredSep: number): V2 {
  let sx = 0, sz = 0, n = 0;
  for (const o of others) {
    if (o === m) continue;
    const dx = m.pos.x - o.pos.x, dz = m.pos.z - o.pos.z;
    const d2 = dx*dx + dz*dz;
    if (d2 > 0 && d2 < desiredSep*desiredSep) { sx += dx / d2; sz += dz / d2; n++; }
  }
  if (!n) return v();
  const desired = setMag({ x: sx, z: sz }, m.maxSpeed);
  return limit({ x: desired.x - m.vel.x, z: desired.z - m.vel.z }, m.maxForce);
}

export function align(m: Mover, others: Mover[], radius: number): V2 {
  let sx = 0, sz = 0, n = 0;
  for (const o of others) if (o !== m && hyp(o.pos.x - m.pos.x, o.pos.z - m.pos.z) < radius) { sx += o.vel.x; sz += o.vel.z; n++; }
  if (!n) return v();
  const desired = setMag({ x: sx / n, z: sz / n }, m.maxSpeed);
  return limit({ x: desired.x - m.vel.x, z: desired.z - m.vel.z }, m.maxForce);
}

export function cohere(m: Mover, others: Mover[], radius: number): V2 {
  let sx = 0, sz = 0, n = 0;
  for (const o of others) if (o !== m && hyp(o.pos.x - m.pos.x, o.pos.z - m.pos.z) < radius) { sx += o.pos.x; sz += o.pos.z; n++; }
  return n ? seek(m, { x: sx / n, z: sz / n }, 0.5) : v();
}

/** follow a polyline path of width `radius`: predict ahead, project onto the path, seek a point further along */
export function followPath(m: Mover, path: V2[], radius: number): V2 {
  if (path.length < 2) return v();
  const ahead = setMag(m.vel.x || m.vel.z ? m.vel : { x: 1, z: 0 }, 1.5);
  const predict = { x: m.pos.x + ahead.x, z: m.pos.z + ahead.z };
  let best: V2 | null = null, bestD = Infinity, dir = v(1, 0);
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i]!, b = path[i + 1]!;
    const ab = sub(b, a);
    const t = Math.max(0, Math.min(1, ((predict.x - a.x) * ab.x + (predict.z - a.z) * ab.z) / (ab.x * ab.x + ab.z * ab.z || 1)));
    const p = { x: a.x + ab.x * t, z: a.z + ab.z * t };
    const d = hyp(predict.x - p.x, predict.z - p.z);
    if (d < bestD) { bestD = d; best = p; dir = setMag(ab, 1); }
  }
  if (!best) return v();
  const target = { x: best.x + dir.x * 1.5, z: best.z + dir.z * 1.5 };
  return bestD > radius ? seek(m, target) : seek(m, target, 0.3);
}

/**
 * Uniform grid for neighbour queries, as flat typed-array linked lists (no Map, no per-cell arrays).
 * Covers ±HALF world units; anything beyond clamps into the edge cells, which stays correct (the
 * caller still measures distances), just slower out there. near() reuses its output array, so a
 * result is only valid until the next call.
 */
class Grid {
  private static readonly HALF = 200;
  private readonly dim: number;
  private readonly head: Int32Array;
  private next = new Int32Array(64);
  private items: Mover[] = [];
  private buf: Mover[] = [];
  constructor(private size: number) {
    this.dim = Math.ceil((2 * Grid.HALF) / size);
    this.head = new Int32Array(this.dim * this.dim).fill(-1);
  }
  private cell(v: number): number {
    const c = Math.floor((v + Grid.HALF) / this.size);
    return c < 0 ? 0 : c >= this.dim ? this.dim - 1 : c;
  }
  rebuild(ms: Mover[]) {
    this.head.fill(-1);
    if (this.next.length < ms.length) this.next = new Int32Array(Math.max(ms.length, this.next.length * 2));
    this.items = ms;
    for (let i = 0; i < ms.length; i++) {
      const m = ms[i]!;
      const k = this.cell(m.pos.x) * this.dim + this.cell(m.pos.z);
      this.next[i] = this.head[k]!;
      this.head[k] = i;
    }
  }
  near(p: V2, r = this.size): Mover[] {
    const out = this.buf;
    out.length = 0;
    const x0 = this.cell(p.x - r), x1 = this.cell(p.x + r), z0 = this.cell(p.z - r), z1 = this.cell(p.z + r);
    for (let x = x0; x <= x1; x++) {
      const row = x * this.dim;
      for (let z = z0; z <= z1; z++) {
        for (let i = this.head[row + z]!; i !== -1; i = this.next[i]!) out.push(this.items[i]!);
      }
    }
    return out;
  }
}

export type VillagerKind = "buy" | "sell" | "you";
export type VillagerState = "arrive" | "flee" | "wander" | "converge";

export type Villager = {
  id: string; // wallet address (one villager per wallet)
  wallet: string;
  kind: VillagerKind;
  usd: number | null;
  size: number; // 0.6..1.6 from trade-size bucket
  pnlPositive: boolean | null; // only when PnL data exists
  building: string; // token address
  home: V2; // the building's door
  exit: V2; // district-edge point (sell destination)
  state: VillagerState;
  mover: Mover;
  age: number;
  /** "you" villagers cycle through several targets */
  route?: V2[];
  tradeAt?: string;
  road?: V2[];
};

/** Walkers answering a focus call run at this multiple of their walking speed. */
const CALL_SPEEDUP = 3;

export type SimOptions = { seed?: number; max?: number; separation?: number };

/** trade size (USD) → body size bucket. Unknown size stays neutral. */
export function sizeForUsd(usd: number | null): number {
  if (usd === null) return 0.9;
  if (usd < 100) return 0.7;
  if (usd < 1_000) return 0.9;
  if (usd < 10_000) return 1.15;
  if (usd < 100_000) return 1.4;
  return 1.6;
}

export class VillageSim {
  readonly villagers: Villager[] = [];
  private spare: Villager[] = [];
  private byId = new Map<string, Villager>();
  private grid: Grid;
  private blocks = new Map<number, Array<V2 & {radius: number}>>();

  /** Rebuild only when plots move. Each obstacle occupies every cell it intersects. */
  setObstacles(lots: ReadonlyArray<V2 & {footprint: number}>) {
    this.blocks.clear();
    for (const {x,z,footprint} of lots) {
      const radius = footprint + .38;
      const obstacle = { x,z,radius };
      for (let i=Math.floor((x-radius)/4); i<=Math.floor((x+radius)/4); i++) {
        for (let j=Math.floor((z-radius)/4); j<=Math.floor((z+radius)/4); j++) {
          const key = i*1024+j;
          const cell = this.blocks.get(key);
          if (cell) cell.push(obstacle);
          else this.blocks.set(key,[obstacle]);
        }
      }
    }
    for (const {mover} of this.villagers) this.clearWalls(mover);
  }

  /** Remove penetration and turn inward motion along the facade, even on a head-on approach. */
  private clearWalls(m: Mover) {
    const cell = this.blocks.get(Math.floor(m.pos.x/4)*1024 + Math.floor(m.pos.z/4));
    if (!cell) return;
    for (const b of cell) {
      const dx=m.pos.x-b.x, dz=m.pos.z-b.z;
      const d2=dx*dx+dz*dz;
      if (d2>=b.radius*b.radius) continue;
      const d=Math.sqrt(d2);
      const nx=d ? dx/d : 1, nz=d ? dz/d : 0;
      m.pos.x=b.x+nx*b.radius;
      m.pos.z=b.z+nz*b.radius;
      const into=m.vel.x*nx+m.vel.z*nz;
      if (into>=0) continue;
      const along=m.vel.z*nx-m.vel.x*nz;
      const speed=Math.min(m.maxSpeed, Math.abs(along)-into*.85)*(along<0?-1:1);
      m.vel.x=-nz*speed;
      m.vel.z=nx*speed;
    }
  }
  private noise: (x: number, y: number) => number;
  private rand: () => number;
  readonly max: number;
  readonly sep: number;
  t = 0;
  private gathering = new Map<string, V2>();
  focus: { building: string; at: V2; radius: number; crowd: Set<string>; facing?: number } | null = null;

  constructor(opts: SimOptions = {}) {
    this.rand = mulberry32(opts.seed ?? 1);
    this.noise = makeNoise2D(opts.seed ?? 1);
    this.max = opts.max ?? 400;
    this.sep = opts.separation ?? 0.9;
    this.grid = new Grid(Math.max(2, this.sep * 2));
  }

  random(): number {
    return this.rand();
  }

  /** Add or refresh a villager for a wallet. Returns false when the pool is full. */
  upsert(spec: Omit<Villager, "mover" | "age" | "state"> & { start?: V2 }): boolean {
    const existing = this.byId.get(spec.id);
    if (existing) {
      if(existing.state==="converge") existing.mover.maxSpeed/=CALL_SPEEDUP;
      Object.assign(existing, { ...spec, mover: existing.mover, state: spec.kind === "sell" ? "flee" : "arrive", age: 0 });
      return true;
    }
    if (this.villagers.length >= this.max) return false;
    const a = this.rand() * Math.PI * 2;
    const start = spec.start ?? (spec.kind === "sell" ? { x: spec.home.x + Math.cos(a) * 0.8, z: spec.home.z + Math.sin(a) * 0.8 } : { x: spec.home.x + Math.cos(a) * (6 + this.rand() * 6), z: spec.home.z + Math.sin(a) * (6 + this.rand() * 6) });
    const recycled = this.spare.pop();
    const mover = recycled?.mover ?? new Mover(0,0);
    mover.pos = v(start.x,start.z);
    mover.vel = v();
    this.clearWalls(mover);
    mover.acc = v();
    mover.maxSpeed = spec.kind === "you" ? 4 : 2.2 + this.rand() * 1.2;
    mover.maxForce = 5;
    const vil: Villager = Object.assign(recycled ?? {}, { route: undefined, tradeAt: undefined, road: undefined }, spec, {mover,age:0,state: spec.kind === "sell" ? "flee" as const : "arrive" as const});
    this.villagers.push(vil);
    this.byId.set(vil.id, vil);
    return true;
  }

  remove(id: string): void {
    const i = this.villagers.findIndex((x) => x.id === id);
    if (i >= 0) { this.spare.push(this.villagers.splice(i, 1)[0]!); this.byId.delete(id); }
  }

  get(id: string): Villager | undefined {
    return this.byId.get(id);
  }

  /**
   * Draw a crowd to a building, e.g. when it is selected: walkers within `radius`, every walker whose
   * last trade was on this building, and the `crowd` nearest walkers wherever they are.
   */
  setFocus(building: string | null, at?: V2, radius = 30, crowd = 0, facing?: number): void {
    this.gathering.clear();
    if (!building || !at) { this.focus = null; return; }
    const nearest = this.villagers.filter((v) => v.kind !== "you")
      .map((v) => ({ id: v.id, d: hyp(v.mover.pos.x - at.x, v.mover.pos.z - at.z) }))
      .sort((a, b) => a.d - b.d).slice(0, crowd).map((x) => x.id);
    this.focus = { building, at, radius, crowd: new Set(nearest), facing };
  }

  /** Leave the doorway open. Form staggered rows along the street, starting near the door. */
  private gatheringPoint(id: string, at: V2, facing?: number): V2 {
    if (facing === undefined) return at;
    const spot = this.gathering.get(id);
    if (spot) return spot;
    const i = this.gathering.size;
    const pair = Math.floor(i / 2);
    const row = pair % 2;
    const along = (i%2 ? 1 : -1) * (.72 + row*.54 + Math.floor(pair/2)*1.28);
    const across = .32 + row*1.32;
    const dx = Math.sin(facing), dz = Math.cos(facing);
    const target = { x: at.x + across*dx + along*dz, z: at.z + across*dz - along*dx };
    this.gathering.set(id,target);
    return target;
  }

  /** walkers answering a focus call this step: bystanders step aside for them */
  private calling = new Set<Mover>();

  step(dt = 1 / 60): void {
    this.t += dt;
    this.grid.rebuild(this.movers);
    this.calling.clear();
    for (const vl of this.villagers) {
      const m = vl.mover;
      vl.age += dt;
      const f = this.focus;
      const pulled = f && vl.kind !== "you" && (vl.building === f.building || f.crowd.has(vl.id) || hyp(m.pos.x - f.at.x, m.pos.z - f.at.z) < f.radius);
      // look only as far as this walker's rules reach: cohesion 3, alignment 2, separation sep×1.6
      const near = this.grid.near(m.pos, pulled ? 3 : vl.state === "wander" ? 2 : this.sep * 1.6);
      // answering a call: the door outweighs neighbour spacing (overlap is still resolved below)
      m.applyForce(scale(separate(m, near, this.sep * 1.6), pulled ? 0.6 : 2.2));
      if (pulled) {
        if(vl.state!=="converge") m.maxSpeed *= CALL_SPEEDUP;
        vl.state = "converge";
        this.calling.add(m);
        m.applyForce(scale(arrive(m, this.gatheringPoint(vl.id, f.at, f.facing), 5), 2));
        m.applyForce(scale(cohere(m, near, 3), 0.3));
      } else {
        if (vl.state === "converge") { m.maxSpeed /= CALL_SPEEDUP; vl.state = vl.kind==="sell"?"flee":"arrive"; }
        if (vl.kind === "you" && vl.route?.length) {
          const tgt = vl.route[0]!;
          m.applyForce(arrive(m, tgt, 3));
          if (hyp(m.pos.x - tgt.x, m.pos.z - tgt.z) < 0.8 && vl.route.length > 1) vl.route.push(vl.route.shift()!);
        } else if (vl.state === "arrive") {
          if (vl.road && hyp(m.pos.x-vl.home.x,m.pos.z-vl.home.z)>3)
            m.applyForce(followPath(m,vl.road,.35));
          else m.applyForce(arrive(m, vl.home, 4));
          if (hyp(m.pos.x - vl.home.x, m.pos.z - vl.home.z) < 1.2 && m.speed() < 0.4) vl.state = "wander";
        } else if (vl.state === "flee") {
          if (vl.road && hyp(m.pos.x-vl.exit.x,m.pos.z-vl.exit.z)>3)
            m.applyForce(followPath(m,vl.road,.35));
          else m.applyForce(seek(m, vl.exit));
          m.applyForce(scale(flee(m, vl.home, 4), 0.8));
          if (hyp(m.pos.x - vl.exit.x, m.pos.z - vl.exit.z) < 1.5) vl.state = "wander";
        } else {
          m.applyForce(wander(m, this.noise, this.t, hashNum(vl.id)));
          m.applyForce(scale(align(m, near, 2), 0.2));
          // stay near where you ended up: soft tether to home (buy) or exit (sell)
          const anchor = vl.kind === "sell" ? vl.exit : vl.home;
          if (hyp(m.pos.x - anchor.x, m.pos.z - anchor.z) > 5) m.applyForce(scale(seek(m, anchor), 0.5));
        }
      }
      m.update(dt);
    }
    this.resolveOverlap();
    if (this.blocks.size) for (const {mover} of this.villagers) this.clearWalls(mover);
  }

  /** positional constraint after steering: guarantees bodies never interpenetrate */
  private resolveOverlap(): void {
    this.grid.rebuild(this.movers);
    for (let iter = 0; iter < 3; iter++) if (!this.resolvePass()) break;
  }

  private get movers(): Mover[] {
    const ms = this.moverBuf;
    ms.length = 0;
    for (const v of this.villagers) ms.push(v.mover);
    return ms;
  }
  private moverBuf: Mover[] = [];

  private resolvePass(): boolean {
    let moved=false;
    const minD = this.sep;
    for (const vl of this.villagers) {
      const a = vl.mover;
      for (const b of this.grid.near(a.pos,minD)) {
        if (b === a) continue;
        let dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
        const d2=dx*dx+dz*dz;
        if(d2>=minD*minD) continue;
        moved=true;
        let d=Math.sqrt(d2);
        if (d < 1e-6) { const ang = (hashNum(vl.id) % 628) / 100; dx = Math.cos(ang); dz = Math.sin(ang); d = 0; }
        const push = (minD - Math.min(d, minD)) / 2 + 1e-4;
        const nx = dx / (d || 1), nz = dz / (d || 1);
        // a walker answering a call isn't shoved back by bystanders; the bystander takes the whole push
        const ca = this.calling.has(a), cb = this.calling.has(b);
        const wa = ca === cb ? 1 : ca ? 0 : 2, wb = 2 - wa;
        a.pos.x-=nx*push*wa; a.pos.z-=nz*push*wa;
        b.pos.x+=nx*push*wb; b.pos.z+=nz*push*wb;
      }
    }
    return moved;
  }

  countNear(p: V2, r: number): number {
    return this.villagers.filter((x) => hyp(x.mover.pos.x - p.x, x.mover.pos.z - p.z) <= r).length;
  }
}

const scale = (a: V2, k: number): V2 => ({ x: a.x * k, z: a.z * k });
function hashNum(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

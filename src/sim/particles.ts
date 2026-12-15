/**
 * Particle systems (Nature of Code ch.4) over a fixed-capacity pool, pushed by a flow field (ch.5).
 * Pure typed arrays: the scene uploads `pos`/`life` straight into a THREE.Points buffer.
 */
import { makeNoise2D } from "./noise";
import { mulberry32 } from "./rng";

export type ParticleKind = 0 | 1 | 2; // 0 ember, 1 smoke, 2 dust

export class FlowField {
  private noise: (x: number, y: number) => number;
  /** direction the wind leans toward (radians), e.g. the district gaining share */
  biasAngle = 0;
  biasStrength = 0; // 0..1
  constructor(seed = 3, public cell = 6) {
    this.noise = makeNoise2D(seed);
  }
  /** unit-ish wind vector at (x, z) at time t */
  at(x: number, z: number, t: number): [number, number] {
    const a = this.noise(x / (this.cell * 6), z / (this.cell * 6) + t * 0.02) * Math.PI * 2;
    const k = this.biasStrength;
    const bx = Math.cos(this.biasAngle), bz = Math.sin(this.biasAngle);
    return [Math.cos(a) * (1 - k) + bx * k, Math.sin(a) * (1 - k) + bz * k];
  }
  /** rotate the bias slowly toward a target angle (shortest way) */
  steerBias(target: number, rate: number, strength: number): void {
    let d = target - this.biasAngle;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    this.biasAngle += Math.max(-rate, Math.min(rate, d));
    this.biasStrength += (strength - this.biasStrength) * 0.05;
  }
}

export class ParticlePool {
  readonly pos: Float32Array; // xyz
  readonly vel: Float32Array;
  readonly life: Float32Array; // remaining seconds, <= 0 dead
  readonly maxLife: Float32Array;
  readonly kind: Uint8Array;
  private free: number[] = [];
  alive = 0;
  private rand: () => number;

  constructor(readonly capacity: number, seed = 9) {
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.kind = new Uint8Array(capacity);
    for (let i = capacity - 1; i >= 0; i--) this.free.push(i);
    this.rand = mulberry32(seed);
  }

  /** returns false (and spawns nothing) when the pool is exhausted */
  spawn(x: number, y: number, z: number, kind: ParticleKind, lifeS: number): boolean {
    const i = this.free.pop();
    if (i === undefined) return false;
    const r = this.rand;
    this.pos[i * 3] = x + (r() - 0.5) * 0.6;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z + (r() - 0.5) * 0.6;
    const up = kind === 0 ? 1.6 + r() * 1.4 : kind === 1 ? 0.5 + r() * 0.4 : 0.05 + r() * 0.1;
    this.vel[i * 3] = (r() - 0.5) * 0.4;
    this.vel[i * 3 + 1] = up;
    this.vel[i * 3 + 2] = (r() - 0.5) * 0.4;
    this.life[i] = lifeS * (0.7 + r() * 0.6);
    this.maxLife[i] = this.life[i]!;
    this.kind[i] = kind;
    this.alive++;
    return true;
  }

  step(dt: number, field: FlowField | null, t: number): void {
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i]! <= 0) continue;
      this.life[i]! -= dt;
      if (this.life[i]! <= 0) {
        this.life[i] = 0;
        this.pos[i * 3 + 1] = -1000; // hide
        this.free.push(i);
        this.alive--;
        continue;
      }
      const k = this.kind[i]!;
      if (field) {
        const [wx, wz] = field.at(this.pos[i * 3]!, this.pos[i * 3 + 2]!, t);
        const w = k === 2 ? 0.6 : k === 1 ? 0.9 : 0.7;
        this.vel[i * 3]! += wx * w * dt;
        this.vel[i * 3 + 2]! += wz * w * dt;
      }
      if (k === 0) this.vel[i * 3 + 1]! *= 1 - 0.3 * dt; // embers slow as they cool
      this.pos[i * 3]! += this.vel[i * 3]! * dt;
      this.pos[i * 3 + 1]! += this.vel[i * 3 + 1]! * dt;
      this.pos[i * 3 + 2]! += this.vel[i * 3 + 2]! * dt;
    }
  }
}

export type Emitter = { x: number; y: number; z: number; kind: ParticleKind; rate: number; life: number; acc: number };

/** accumulate fractional emissions; rate in particles/second */
export function emit(pool: ParticlePool, e: Emitter, dt: number): void {
  e.acc += e.rate * dt;
  while (e.acc >= 1) {
    e.acc -= 1;
    if (!pool.spawn(e.x, e.y, e.z, e.kind, e.life)) { e.acc = 0; break; }
  }
}

/** heat ratio → ember rate (particles/s); 0 below hot */
export function emberRate(ratio: number | null, hot: boolean): number {
  if (!hot || ratio === null) return 0;
  return Math.min(40, 4 + (ratio - 3) * 4);
}

/** pulse ring: amplitude and frequency grow with the heat ratio */
export function pulse(ratio: number, t: number): number {
  const amp = Math.min(0.5, 0.12 + (ratio - 3) * 0.04);
  const freq = Math.min(3.5, 0.8 + (ratio - 3) * 0.25);
  return 1 + amp * Math.sin(t * freq * Math.PI * 2);
}

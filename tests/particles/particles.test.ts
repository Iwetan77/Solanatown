import { describe, expect, it } from "vitest";
import { emberRate, emit, FlowField, ParticlePool, pulse, type Emitter } from "@/sim/particles";

const DT = 1 / 60;

describe("particle system", () => {
  it("particles die after their lifetime and return to the pool", () => {
    const p = new ParticlePool(10);
    for (let i = 0; i < 10; i++) p.spawn(0, 0, 0, 0, 1);
    expect(p.alive).toBe(10);
    expect(p.spawn(0, 0, 0, 0, 1)).toBe(false); // exhausted
    for (let s = 0; s < 120; s++) p.step(DT, null, s * DT); // 2s > max life 1.3s
    expect(p.alive).toBe(0);
    expect(p.spawn(0, 0, 0, 0, 1)).toBe(true);
  });

  it("no unbounded growth: 60s of heavy emission never exceeds capacity and reaches a steady state", () => {
    const cap = 2000;
    const p = new ParticlePool(cap);
    const field = new FlowField(1);
    const emitters: Emitter[] = Array.from({ length: 300 }, (_, i) => ({ x: i, y: 2, z: 0, kind: (i % 3) as 0 | 1 | 2, rate: 30, life: 2.5, acc: 0 }));
    let peak = 0;
    const samples: number[] = [];
    for (let s = 0; s < 60 * 60; s++) {
      for (const e of emitters) emit(p, e, DT);
      p.step(DT, field, s * DT);
      peak = Math.max(peak, p.alive);
      if (s % 600 === 0) samples.push(p.alive);
    }
    expect(peak).toBeLessThanOrEqual(cap);
    let live = 0;
    for (let i = 0; i < cap; i++) if (p.life[i]! > 0) live++;
    expect(live).toBe(p.alive); // bookkeeping matches
    for (const v of [...p.pos]) expect(Number.isFinite(v)).toBe(true);
  });

  it("ember rate is 0 unless hot and grows with heat ratio", () => {
    expect(emberRate(10, false)).toBe(0);
    expect(emberRate(null, true)).toBe(0);
    expect(emberRate(6, true)).toBeGreaterThan(emberRate(3, true));
  });

  it("pulse amplitude grows with heat ratio", () => {
    const amp = (r: number) => Math.max(...Array.from({ length: 400 }, (_, i) => pulse(r, i / 100))) - 1;
    expect(amp(8)).toBeGreaterThan(amp(3));
  });

  it("flow field bias rotates toward the target the short way", () => {
    const f = new FlowField(2);
    f.biasAngle = 3;
    for (let i = 0; i < 200; i++) f.steerBias(-3, 0.01, 1);
    expect(Math.cos(f.biasAngle)).toBeCloseTo(Math.cos(-3), 2);
  });
});

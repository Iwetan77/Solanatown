import { describe, expect, it } from "vitest";
import { arrive, Mover, seek, VillageSim, type V2 } from "@/sim/agents";

const DT = 1 / 60;

function crowd(seed: number, n = 60): VillageSim {
  const sim = new VillageSim({ seed, separation: 0.9 });
  const home: V2 = { x: 0, z: 0 };
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    sim.upsert({ id: `w${i}`, wallet: `w${i}`, kind: "buy", usd: 100, size: 1, pnlPositive: null, building: "B", home, exit: { x: 50, z: 0 }, start: { x: Math.cos(a) * 15, z: Math.sin(a) * 15 } });
  }
  return sim;
}

describe("steering", () => {
  it("arrive decelerates near the target and stops within the slow radius", () => {
    const m = new Mover(-20, 0, 3, 6);
    const target = { x: 0, z: 0 };
    const speeds: number[] = [];
    for (let i = 0; i < 1200; i++) { m.applyForce(arrive(m, target, 4)); m.update(DT); speeds.push(m.speed()); }
    expect(Math.hypot(m.pos.x, m.pos.z)).toBeLessThan(0.3);
    expect(m.speed()).toBeLessThan(0.05);
    // it was at max speed far away and slower once inside the radius
    expect(Math.max(...speeds)).toBeGreaterThan(2.9);
  });

  it("speed never exceeds maxSpeed, even under huge forces", () => {
    const m = new Mover(0, 0, 2.5, 6);
    for (let i = 0; i < 2000; i++) {
      m.applyForce({ x: 1e6 * Math.cos(i), z: 1e6 * Math.sin(i * 1.3) });
      m.applyForce(seek(m, { x: 100, z: 100 }));
      m.update(DT);
      expect(m.speed()).toBeLessThanOrEqual(2.5 + 1e-9);
    }
  });
});

describe("village sim", () => {
  it("separation keeps a minimum distance in a crowd of 60 over 600 steps", () => {
    const sim = crowd(3);
    let worst = Infinity;
    for (let s = 0; s < 600; s++) {
      sim.step(DT);
      if (s % 20 === 19) {
        const v = sim.villagers;
        for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) worst = Math.min(worst, Math.hypot(v[i]!.mover.pos.x - v[j]!.mover.pos.x, v[i]!.mover.pos.z - v[j]!.mover.pos.z));
      }
    }
    expect(worst).toBeGreaterThanOrEqual(0.9 * 0.85);
  });

  it("is deterministic for a given seed", () => {
    const a = crowd(11), b = crowd(11);
    for (let s = 0; s < 500; s++) { a.step(DT); b.step(DT); }
    expect(a.villagers.map((v) => [v.mover.pos.x, v.mover.pos.z])).toEqual(b.villagers.map((v) => [v.mover.pos.x, v.mover.pos.z]));
  });

  it("no NaN positions after 10k steps with mixed buy/sell/wander and focus", () => {
    const sim = crowd(5, 80);
    for (let i = 0; i < 40; i++) sim.upsert({ id: `s${i}`, wallet: `s${i}`, kind: "sell", usd: null, size: 1, pnlPositive: false, building: "C", home: { x: 10, z: 10 }, exit: { x: 40, z: 40 } });
    for (let s = 0; s < 10_000; s++) {
      if (s === 3000) sim.setFocus("B", { x: 0, z: 0 }, 40);
      if (s === 7000) sim.setFocus(null);
      sim.step(DT);
    }
    for (const v of sim.villagers) { expect(Number.isFinite(v.mover.pos.x)).toBe(true); expect(Number.isFinite(v.mover.pos.z)).toBe(true); }
  }, 60_000);

  it("caps the pool and dedupes wallets", () => {
    const sim = new VillageSim({ seed: 1, max: 10 });
    for (let i = 0; i < 25; i++) sim.upsert({ id: `w${i % 15}`, wallet: `w${i % 15}`, kind: "buy", usd: 1, size: 1, pnlPositive: null, building: "B", home: { x: 0, z: 0 }, exit: { x: 1, z: 1 } });
    expect(sim.villagers.length).toBe(10);
    expect(new Set(sim.villagers.map((v) => v.id)).size).toBe(10);
  });

  it("focus pulls nearby villagers into the building's radius", () => {
    const sim = new VillageSim({ seed: 2 });
    for (let i = 0; i < 50; i++) sim.upsert({ id: `w${i}`, wallet: `w${i}`, kind: "buy", usd: 1, size: 1, pnlPositive: null, building: `X${i}`, home: { x: 20 + (i % 7), z: (i % 5) * 3 }, exit: { x: 50, z: 0 } });
    for (let s = 0; s < 300; s++) sim.step(DT);
    const before = sim.countNear({ x: 0, z: 0 }, 6);
    sim.setFocus("B", { x: 0, z: 0 }, 40);
    for (let s = 0; s < 900; s++) sim.step(DT);
    expect(sim.countNear({ x: 0, z: 0 }, 6)).toBeGreaterThan(before + 20);
  });

  it("focus calls the house's own traders and the nearest crowd even from beyond the radius", () => {
    const sim = new VillageSim({ seed: 3 });
    // 40 walkers homed 60-70 units away, well outside a radius of 10; 5 of them traded house B
    for (let i = 0; i < 40; i++) sim.upsert({ id: `w${i}`, wallet: `w${i}`, kind: "buy", usd: 1, size: 1, pnlPositive: null,
      building: i < 5 ? "B" : `X${i}`, home: { x: 60 + (i % 8) * 1.3, z: (i % 5) * 2 }, exit: { x: 90, z: 0 } });
    for (let s = 0; s < 300; s++) sim.step(DT);
    sim.setFocus("B", { x: 0, z: 0 }, 10, 12);
    for (let s = 0; s < 60 * 30; s++) sim.step(DT);
    expect(sim.countNear({ x: 0, z: 0 }, 6)).toBeGreaterThanOrEqual(12);
    const own = ["w0", "w1", "w2", "w3", "w4"].map((id) => sim.get(id)!);
    for (const v of own) expect(Math.hypot(v.mover.pos.x, v.mover.pos.z)).toBeLessThan(8);
  });

  it("a called crowd gets out of a dense hub of other walkers quickly", () => {
    // Live shape: ~100 walkers packed round one busy house; the selected house is 60 units away.
    const sim = new VillageSim({ seed: 4, separation: 0.85 });
    for (let i = 0; i < 120; i++) sim.upsert({ id: `h${i}`, wallet: `h${i}`, kind: i % 4 ? "buy" : "sell", usd: 1, size: 1, pnlPositive: null,
      building: "HUB", home: { x: 60, z: 0 }, exit: { x: 90, z: 0 } });
    for (let s = 0; s < 600; s++) sim.step(DT);
    sim.setFocus("B", { x: 0, z: 0 }, 10, 24);
    for (let s = 0; s < 60 * 8; s++) sim.step(DT);
    expect(sim.countNear({ x: 0, z: 0 }, 6)).toBeGreaterThanOrEqual(8); // the e2e gate, with 8 s instead of 10
  });
});


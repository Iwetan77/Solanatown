import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { buildModel } from "@/sim/model";
import { computeLayout, pointInPolygon, RING_RADII } from "@/sim/layout";
import { fakeAddr, manyTokens, token } from "../helpers/tokens";
import { mulberry32 } from "@/sim/rng";

const hash = (o: unknown) => createHash("sha256").update(JSON.stringify(o)).digest("hex");

describe("layout", () => {
  const tokens = manyTokens(300);
  const m = buildModel(tokens);

  it("is deterministic: same input → identical hash across 3 runs", () => {
    const hs = [0, 1, 2].map(() => hash(computeLayout(m.buildings, m.districts)));
    expect(new Set(hs).size).toBe(1);
  });

  it("places every building", () => {
    const L = computeLayout(m.buildings, m.districts);
    expect(L.buildings.length).toBe(m.buildings.length);
  });

  it("no building footprints overlap", () => {
    const L = computeLayout(m.buildings, m.districts);
    const b = L.buildings;
    for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) {
      const d = Math.hypot(b[i]!.x - b[j]!.x, b[i]!.z - b[j]!.z);
      expect(d, `${b[i]!.id} vs ${b[j]!.id}`).toBeGreaterThanOrEqual(b[i]!.footprint + b[j]!.footprint);
    }
  });

  it("every building is inside its district polygon", () => {
    const L = computeLayout(m.buildings, m.districts);
    const poly = new Map(L.districts.map((d) => [d.id, d.polygon]));
    for (const p of L.buildings) {
      if (p.district === "downtown") { expect(Math.hypot(p.x, p.z)).toBeLessThan(RING_RADII.center); continue; }
      if (p.district === "ghost-town") {
        expect(p.x).toBeGreaterThan(L.ghostTown!.x0); expect(p.x).toBeLessThan(L.ghostTown!.x1);
        continue;
      }
      expect(pointInPolygon([p.x, p.z], poly.get(p.district)!), p.id).toBe(true);
    }
  });

  it("district angle is proportional to volume share (above the minimum width)", () => {
    const L = computeLayout(m.buildings, m.districts);
    const big = [...L.districts].filter((d) => d.id !== "downtown").sort((a, b) => b.share - a.share).slice(0, 2);
    const ratioAngle = (big[0]!.a1 - big[0]!.a0) / (big[1]!.a1 - big[1]!.a0);
    expect(ratioAngle).toBeCloseTo(big[0]!.share / big[1]!.share, 1);
  });

  it("a new snapshot with one extra token moves almost nothing", () => {
    const a = computeLayout(m.buildings, m.districts);
    const extra = manyTokens(301).slice(300); // one more token, same districts/shares
    const m2 = { buildings: [...m.buildings, ...buildModel(extra).buildings.map((b) => ({ ...b, district: m.buildings[0]!.district }))], districts: m.districts };
    const b = computeLayout(m2.buildings, m2.districts);
    const pos = new Map(b.buildings.map((p) => [p.id, p]));
    const moved = a.buildings.filter((p) => { const q = pos.get(p.id)!; return Math.hypot(p.x - q.x, p.z - q.z) > 1e-9; });
    expect(moved.length).toBeLessThanOrEqual(3);
  });

  it("places every token when one low-volume district holds most of them (live shape: unclassified majority)", () => {
    // Mirrors a real snapshot: 164 of 300 tokens had no metadata yet but only ~10% of volume.
    const r = mulberry32(9);
    const crowd = Array.from({ length: 180 }, () => token({ address: fakeAddr(r), symbol: "C", info: null,
      liquidityUsd: 10 ** (3.5 + r() * 2), ageHours: 2 + r() * 300, volume: { h1: 50, h24: 1_000 } }));
    const rich = Array.from({ length: 100 }, (_, i) => token({ address: fakeAddr(r), symbol: "R",
      info: { categories: [{ id: ["ai-agents", "dog", "elon", "animal"][i % 4]!, name: "N" }], top10Pct: null, holders: null,
        mintAuthority: "unknown", freezeAuthority: "unknown", honeypot: "unknown", gtScore: null, devHoldingPct: null, launchpad: null, fetchedAt: "" },
      liquidityUsd: 10 ** (4 + r() * 2), ageHours: 50 + r() * 300, volume: { h1: 5_000, h24: 200_000 } }));
    const m = buildModel([...crowd, ...rich]);
    const l = computeLayout(m.buildings, m.districts);
    expect(l.buildings.length).toBe(m.buildings.length);
  });

  it("keeps houses where they were across a refresh in which volume shares shift", () => {
    const L1 = computeLayout(m.buildings, m.districts);
    const prev = new Map(L1.buildings.map((p) => [p.id, { x: p.x, z: p.z, district: p.district, slot: p.slot }]));
    // next snapshot: every token's 24h volume moves by up to ±40%, so every sector angle changes
    const r = mulberry32(5);
    const next = buildModel(tokens.map((t) => ({ ...t, volume: { ...t.volume, h24: (t.volume.h24 ?? 0) * (0.6 + r() * 0.8) } })));
    const fresh = computeLayout(next.buildings, next.districts);
    const kept = computeLayout(next.buildings, next.districts, 7, prev);
    const stay = (L: typeof L1) => L.buildings.filter((p) => { const q = prev.get(p.id)!; return Math.hypot(p.x - q.x, p.z - q.z) < 1e-9; }).length;
    expect(kept.buildings.length).toBe(next.buildings.length);
    expect(stay(kept) / kept.buildings.length).toBeGreaterThan(0.85);
    expect(stay(kept)).toBeGreaterThan(stay(fresh)); // without memory the town reshuffles
  });
});


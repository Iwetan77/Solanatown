import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { buildModel } from "@/sim/model";
import { computeLayout, pointInPolygon } from "@/sim/layout";
import { manyTokens } from "../helpers/tokens";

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
      if (p.district === "downtown") { expect(Math.hypot(p.x, p.z)).toBeLessThan(17); continue; }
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
});

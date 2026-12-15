import { describe, expect, it } from "vitest";
import { buildModel, crackLevel, ghostStatus, heatRatio, heightFor, isHot, primaryCategory, ringFor } from "@/sim/model";
import { GHOST, HEAT } from "@/sim/config";
import { manyTokens, token } from "../helpers/tokens";

describe("heat ratio is relative to the token's own baseline", () => {
  it("a major with 10x the volume of a small token but a stable rate is NOT hot", () => {
    const major = token({ volume: { h1: 2_000_000, h24: 48_000_000 }, liquidityUsd: 50e6 }); // 2M/h, baseline 46M/23h = 2M/h
    const r = heatRatio(major);
    expect(r).toBeCloseTo(1, 5);
    expect(isHot(r, major.volume.h1)).toBe(false);
  });
  it("a small token with a 6x jump vs its own last 23h IS hot", () => {
    const base = 1_000; // $1k/h for 23h, then $6k in the last hour
    const small = token({ volume: { h1: 6 * base, h24: 23 * base + 6 * base } });
    const r = heatRatio(small);
    expect(r).toBeCloseTo(6, 5);
    expect(isHot(r, small.volume.h1)).toBe(true);
  });
  it("tiny absolute volume never counts as hot even at a big ratio (noise floor)", () => {
    const t = token({ volume: { h1: HEAT.minH1VolumeUsd - 1, h24: HEAT.minH1VolumeUsd } });
    expect(isHot(heatRatio(t), t.volume.h1)).toBe(false);
  });
  it("uses age as the baseline window for tokens younger than 24h; null when too young", () => {
    const young = token({ ageHours: 5, volume: { h1: 4_000, h24: 8_000 } }); // baseline 4k over 4h = 1k/h
    expect(heatRatio(young)).toBeCloseTo(4, 5);
    expect(heatRatio(token({ ageHours: 1.1, volume: { h1: 10_000, h24: 10_000 } }))).toBeNull();
  });
  it("never turns a missing or zero baseline into a numeric spike", () => {
    expect(heatRatio(token({volume:{h1:4500,h24:4500}}))).toBeNull();
    expect(heatRatio(token({ageHours:null,volume:{h1:4500,h24:4600}}))).toBeNull();
  });
  it("missing volume gives null, not 0", () => {
    expect(heatRatio(token({ volume: { h1: null } }))).toBeNull();
  });
});

describe("ghost classification boundaries", () => {
  it("below the floor is ghost, at the floor is not", () => {
    expect(ghostStatus(GHOST.liquidityFloorUsd - 0.01, null).ghost).toBe(true);
    expect(ghostStatus(GHOST.liquidityFloorUsd, null).ghost).toBe(false);
  });
  it("an 80% drop from the recorded peak is ghost; 79% is not", () => {
    const peak = 100_000;
    expect(ghostStatus(peak * 0.2, peak).ghost).toBe(true);
    expect(ghostStatus(peak * 0.21, peak).ghost).toBe(false);
  });
  it("collapse vs a dust peak is ignored", () => {
    expect(ghostStatus(1_100, GHOST.minPeakForCollapseUsd - 1).ghost).toBe(false);
  });
  it("unknown liquidity is never a ghost", () => {
    expect(ghostStatus(null, 1e6).ghost).toBe(false);
  });
  it("the reason states the real numbers", () => {
    expect(ghostStatus(10_000, 100_000).reason).toBe("liquidity fell 90% from the $100.0K peak we recorded");
  });
});

describe("other mappings", () => {
  it("crack level from top-10 share; unknown stays null", () => {
    expect(crackLevel(null)).toBeNull();
    expect([10, 30, 50, 70, 99].map((v) => crackLevel(v))).toEqual([0, 1, 2, 3, 3]);
  });
  it("height is monotonic in liquidity and log-scaled", () => {
    expect(heightFor(1e4)).toBeLessThan(heightFor(1e5));
    expect(heightFor(1e6) - heightFor(1e5)).toBeCloseTo(heightFor(1e5) - heightFor(1e4), 5);
  });
  it("spoofed FDV with thin liquidity does not reach the center ring", () => {
    expect(ringFor(token({ fdvUsd: 3e9, liquidityUsd: 20_000 }), false)).toBe("middle");
    expect(ringFor(token({ fdvUsd: 3e9, liquidityUsd: 2e6 }), false)).toBe("center");
    expect(ringFor(token({ ageHours: 3 }), false)).toBe("frontier");
  });
  it("narrative beats launchpad; no info is 'not yet classified'", () => {
    const t = token({ info: { ...manyTokens(1)[0]!.info!, categories: [{ id: "pump-fun", name: "Pump Fun" }, { id: "wojak", name: "Wojak" }] } });
    expect(primaryCategory(t).id).toBe("wojak");
    expect(primaryCategory(token({ info: null })).name).toBe("Not yet classified");
  });
  it("buildModel: district shares sum to 1 and every building has a district", () => {
    const { buildings, districts } = buildModel(manyTokens(200));
    const live = districts.filter((d) => d.id !== "ghost-town" && d.id !== "downtown");
    expect(live.reduce((s, d) => s + d.share, 0)).toBeCloseTo(1, 6);
    const ids = new Set(districts.map((d) => d.id));
    for (const b of buildings) expect(ids.has(b.district)).toBe(true);
  });
  it("majors go downtown and do not count toward narrative share", () => {
    const toks = [...manyTokens(50), token({ address: "Maj1111111111111111111111111111111111111111", liquidityUsd: 2e7, volume: { h1: 1e6, h24: 1e9 } })];
    const { buildings, districts } = buildModel(toks);
    expect(buildings.find((b) => b.id.startsWith("Maj"))!.district).toBe("downtown");
    const live = districts.filter((d) => d.id !== "ghost-town" && d.id !== "downtown");
    expect(live.reduce((s, d) => s + d.volumeH24, 0)).toBeLessThan(1e9);
  });
  it("boarded door only for a raised flag, never for unknown", () => {
    const base = manyTokens(1)[0]!.info!;
    const unknown = buildModel([token({ info: { ...base, mintAuthority: "unknown", honeypot: "unknown" } })]).buildings[0]!;
    const raised = buildModel([token({ info: { ...base, mintAuthority: "yes" } })]).buildings[0]!;
    expect(unknown.boarded).toBe(false);
    expect(raised.boarded).toBe(true);
  });
});

describe("implausible liquidity", () => {
  it("sends a pool reporting more than any real Solana pool holds to Ghost Town, with the number in its reason", () => {
    const g = ghostStatus(691_812_672_137, null);
    expect(g.ghost).toBe(true);
    expect(g.reason).toContain("691.81B");
    expect(ghostStatus(1_999_000_000, null).ghost).toBe(false);
  });
});


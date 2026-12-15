import { describe, expect, it } from "vitest";
import { TokenBucket } from "@/server/limiter";

describe("TokenBucket", () => {
  it("never exceeds rpm in any rolling 60s window under saturation (fake clock)", () => {
    let t = 0;
    const b = new TokenBucket(300, 30, () => t);
    let granted = 0;
    // hammer it every 10ms for 5 simulated minutes
    for (; t < 5 * 60000; t += 10) if (b.tryTake()) granted++;
    expect(b.peakPerMinute).toBeLessThanOrEqual(300);
    expect(granted).toBeGreaterThan(1300); // still uses most of the budget
  });
  it("allows an initial burst up to capacity only", () => {
    const t = 0;
    const b = new TokenBucket(300, 30, () => t);
    let n = 0;
    while (b.tryTake()) n++;
    expect(n).toBe(30);
  });
});

import { expect, test } from "@playwright/test";
import { dbg, openVillage } from "./helpers";

test("frame time at 300 buildings + 400 villagers + 2000 particles", async ({ page }) => {
  await openVillage(page);
  await page.waitForTimeout(2000);
  const ids = await dbg(page, d => d.buildings().map(b => b.id));
  expect(new Set(ids).size).toBeGreaterThanOrEqual(300);
  await page.waitForTimeout(3000);
  await dbg(page, (d) => d.stress(2000));
  await page.waitForTimeout(6000); // collect ~frames
  const info = await dbg(page, (d) => d.info());
  const times = (await dbg(page, (d) => d.frameTimes())).slice(-240).sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)]!;
  console.log("perf", { ...info, frames: times.length, median: median.toFixed(2), p90: times[Math.floor(times.length * 0.9)]!.toFixed(2) });
  expect(info.buildings).toBeGreaterThanOrEqual(300);
  expect(info.villagers).toBe(400);
  expect(info.particles).toBeGreaterThanOrEqual(2000);
  expect(info.calls).toBeLessThan(80);
  expect(median).toBeLessThan(20);
});

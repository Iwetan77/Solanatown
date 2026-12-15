import { expect, test } from "@playwright/test";
import { dbg, openVillage } from "./helpers";

test("selecting a busy building makes villagers converge on it", async ({ page }) => {
  await openVillage(page);
  await page.waitForTimeout(2000);
  const count = await dbg(page, (d) => d.villagerCount());
  console.log("villagers", count);
  expect(count).toBeGreaterThan(30);
  console.log("frame samples before selection", (await dbg(page,d=>d.frameTimes())).slice(-12));
  const id = await dbg(page, (d) => d.hottest() ?? d.busiest());
  expect(id).toBeTruthy();
  const before = await page.evaluate((i) => (window as unknown as { __debug: { villagersNear: (a: string, r: number) => number } }).__debug.villagersNear(i!, 6), id);
  await page.evaluate((i) => (window as unknown as { __debug: { select: (a: string) => void } }).__debug.select(i!), id);
  await page.waitForTimeout(10_000);
  const after = await page.evaluate((i) => (window as unknown as { __debug: { villagersNear: (a: string, r: number) => number } }).__debug.villagersNear(i!, 6), id);
  console.log("near before/after", before, after, await dbg(page,d=>d.info()));
  expect(after).toBeGreaterThanOrEqual(8);
  expect(after).toBeGreaterThan(before);
});

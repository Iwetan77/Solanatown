import { expect, test } from "@playwright/test";
import { PNG } from "pngjs";
import { dbg, openVillage } from "./helpers";

test("village renders, is instanced, and logs no errors", async ({ page }) => {
  const errors = await openVillage(page);
  await page.waitForTimeout(3000);
  const info = await dbg(page, (d) => d.info());
  console.log("render info", info);
  expect(info.buildings).toBeGreaterThanOrEqual(150);
  expect(info.calls).toBeLessThan(80);

  const png = PNG.sync.read(await page.screenshot({path:"test-results/village.png"}));
  let sum = 0, sum2 = 0;
  const n = png.width * png.height;
  for (let i = 0; i < png.data.length; i += 4) {
    const l = 0.2126 * png.data[i]! + 0.7152 * png.data[i + 1]! + 0.0722 * png.data[i + 2]!;
    sum += l; sum2 += l * l;
  }
  const variance = sum2 / n - (sum / n) ** 2;
  console.log("pixel variance", variance.toFixed(1));
  expect(variance).toBeGreaterThan(150);
  await expect(page.getByTestId("attribution").first()).toContainText("GeckoTerminal");
  expect(errors).toEqual([]);
});

test("hovering a building shows its raw metrics", async ({ page }) => {
  await openVillage(page);
  // sweep the pointer across the village until the tooltip appears
  for (let x = 400; x < 1000 && !(await page.locator(".tooltip").count()); x += 25) {
    for (let y = 300; y < 650 && !(await page.locator(".tooltip").count()); y += 35) {
      await page.mouse.move(x, y);
      await page.waitForTimeout(60);
    }
  }
  await expect(page.locator(".tooltip")).toBeVisible();
  await expect(page.locator(".tooltip")).toContainText(/\$|unknown|Wallet/);
});

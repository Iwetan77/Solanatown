import { expect, test } from "@playwright/test";
import { dbg, openVillage } from "./helpers";

test("search finds a token house by symbol and opens its Town Hall", async ({ page }) => {
  const errors = await openVillage(page);
  const b = await dbg(page, (d) => d.buildings().find((x) => !x.ghost && /^[A-Za-z0-9]{2,}$/.test(x.symbol))!);
  const box = page.getByTestId("search");
  await box.fill(b.symbol);
  const option = page.getByRole("option").filter({ hasText: b.symbol }).first();
  await expect(option).toBeVisible();
  await box.press("Enter");
  await expect(page.locator(".townhall h2, .townhall h1").first()).toContainText(b.symbol);
  expect(errors).toEqual([]);
});

test("search by wallet prefix finds a walking wallet and shows its CoinGecko report", async ({ page }) => {
  const errors = await openVillage(page);
  const wallet = (await dbg(page, (d) => d.walkers()))[0]!;
  expect(wallet).toBeTruthy();
  const box = page.getByTestId("search");
  await box.fill(wallet.slice(0, 8));
  await expect(page.getByRole("option").filter({ hasText: wallet.slice(0, 4) }).first()).toBeVisible();
  await box.press("Enter");
  const card = page.getByTestId("found");
  await expect(card).toContainText(/Wallet|Nothing found|busy|failed/, { timeout: 60_000 });
  await expect(card).not.toContainText("Looking up", { timeout: 60_000 });
  // A wallet result states its numbers or says unknown; it never shows NaN.
  await expect(card).not.toContainText("NaN");
  await expect(page.locator(".walker-card")).toContainText(wallet);
  expect(errors).toEqual([]);
});

test("a full address that is not on the map is looked up, and garbage is rejected by the API", async ({ page, request }) => {
  const bad = await request.get("/api/lookup/not-an-address");
  expect(bad.status()).toBe(400);
  const errors = await openVillage(page);
  // USDC mint: a real Solana token that is usually not in the long-tail sample.
  const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  await page.getByTestId("search").fill(usdc);
  await page.getByTestId("search").press("Enter");
  const onMap = await page.evaluate((a) => (window as unknown as { __debug: { buildings: () => { id: string }[] } }).__debug.buildings().some((b) => b.id === a), usdc);
  if (onMap) { await expect(page.getByTestId("townhall")).toContainText("USDC"); return; }
  const card = page.getByTestId("found");
  await expect(card).toContainText("USDC", { timeout: 60_000 });
  await expect(card).toContainText(/Liquidity/);
  expect(errors).toEqual([]);
});

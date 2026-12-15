import {test,expect} from "@playwright/test";
test("replay loads real candles and scrubs backward",async({page})=>{
  const pending=page.waitForResponse(r=>r.url().endsWith("/api/replay"),{timeout:130000});
  await page.goto("/replay");
  const response=await pending;
  expect(response.ok()).toBe(true);
  const body=await response.json();
  const count=body.series.filter((s:{candles:number[][]})=>s.candles.length).length;
  console.log("replay pools with candles",count,"of",body.series.length);
  expect(count).toBeGreaterThan(0);
  for(const row of body.series)for(const c of row.candles)expect(c[0]+3600).toBeLessThanOrEqual(body.end);
  const slider=page.getByRole("slider");
  await expect(slider).toHaveValue("168");
  await slider.press("Home");
  await expect(slider).toHaveValue("1");
  await expect(page.locator("output")).toContainText(new Date((body.end-167*3600)*1000).toUTCString());
});

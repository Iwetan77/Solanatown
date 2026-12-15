import {test,expect} from "@playwright/test";
import {openVillage,dbg} from "./helpers";

test("capture live submission media", async({page})=>{
  test.skip(process.env.CAPTURE_MEDIA!=="1","Manual media refresh");
  const errors=await openVillage(page);
  await page.evaluate(()=>document.fonts.ready);
  await page.waitForTimeout(3000);
  await page.screenshot({path:"docs/media/town.png"});

  const b=await dbg(page,d=>d.buildings().find(b=>b.id===d.hottest())??d.buildings().find(b=>b.ghost));
  console.log("featured building",b);
  await page.getByRole("button",{name:b?.hot?"Hottest":"Ghost Town",exact:true}).click();
  await expect(page.getByTestId("share")).toBeEnabled();
  await page.mouse.move(0,0);
  await page.waitForTimeout(3500);
  await page.screenshot({path:"docs/media/hall.png"});
  await page.getByRole("button",{name:"Close Town Hall"}).click().catch(()=>page.keyboard.press("Escape"));

  // wallet report from a wallet that is walking in the village
  const wallet=(await dbg(page,d=>d.walkers()))[0]!;
  await page.getByTestId("search").fill(wallet.slice(0,8));
  await page.getByTestId("search").press("Enter");
  await expect(page.getByTestId("found")).not.toContainText("Looking up",{timeout:60_000});
  await page.mouse.move(0,0);
  await page.waitForTimeout(3000);
  await page.screenshot({path:"docs/media/search.png"});

  await page.goto("/almanac");
  await page.evaluate(()=>document.fonts.ready);
  await page.screenshot({path:"docs/media/almanac.png"});
  expect(errors).toEqual([]);
});

import {test,expect} from "@playwright/test";
import {dbg,openVillage} from "./helpers";

test("Town Hall copies the exact CA, explains deductions and exports a real PNG",async({page})=>{
  const errors=await openVillage(page);
  const token=await dbg(page,d=>d.buildings().find(b=>b.ghost));
  expect(token).toBeTruthy();
  await page.getByRole("button",{name:"Ghost Town",exact:true}).click();
  await expect(page.getByTestId("townhall")).toBeVisible();
  await page.getByTestId("copy-ca").click();
  expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe(token!.id);
  await expect(page.getByTestId("reason").first()).toBeVisible();
  await page.getByTestId("share").click();
  for(const reason of await page.getByTestId("reason").locator("span").allTextContents())expect(reason).toMatch(/\d/);
  const card=page.getByTestId("share-img");
  await expect(card).toBeVisible();
  const data=await card.evaluate(async(img:HTMLImageElement)=>{
    await img.decode();
    const blob=await (await fetch(img.src)).blob();
    return {type:blob.type,width:img.naturalWidth,height:img.naturalHeight,size:blob.size};
  });
  expect(data).toMatchObject({type:"image/png",width:1200,height:630});
  expect(data.size).toBeGreaterThan(10000);
  expect(errors).toEqual([]);
});

import {expect,test} from "@playwright/test";
import {openVillage,dbg} from "./helpers";

const address="11111111111111111111111111111111";
test("read-only Wallet Standard connection tours just the matched doors and handles an empty wallet",async({page})=>{
  await page.addInitScript((address)=>{
    window.addEventListener("wallet-standard:app-ready",e=>{
      const account={address,publicKey:new Uint8Array(32),chains:["solana:mainnet"],features:["solana:signTransaction"]};
      const wallet={
        name:"Backpack",version:"1.0.0",chains:account.chains,accounts:[] as typeof account[],
        features:{
          "standard:events":{version:"1.0.0",on:()=>()=>{}},
          "standard:connect":{version:"1.0.0",connect:async()=>{wallet.accounts=[account];return {accounts:wallet.accounts};}},
          "standard:disconnect":{version:"1.0.0",disconnect:async()=>{wallet.accounts=[];}},
          "solana:signTransaction":{version:"1.0.0",supportedTransactionVersions:["legacy"],signTransaction:()=>{throw Error("Signing prohibited");}}
        }
      };
      (e as CustomEvent).detail.register(wallet);
    });
  },address);
  const errors=await openVillage(page);
  const ids=await dbg(page,d=>d.buildings().slice(0,2).map(b=>b.id));
  const doors=await dbg(page,d=>d.buildings().slice(0,2).map(b=>d.door(b.id)));
  let holdings=[...ids,address];
  await page.route("**/api/wallet/"+address,r=>r.fulfill({json:{address,holdings,pnl:7.25}}));
  async function connect(){
    await page.getByRole("button",{name:"Connect wallet"}).click();
    await page.getByRole("button",{name:"Backpack"}).click();
    await expect(page.locator(".home-label")).toContainText("7.25");
    await expect(page.getByTestId("your-house")).toBeVisible();
  }
  await connect();
  const tour=await dbg(page,d=>d.tour());
  expect(tour.wallet).toBe(address);
  expect(tour.targets).toEqual(ids);
  expect(tour.route).toHaveLength(2);
  expect(tour.route).toEqual(expect.arrayContaining(doors));
  await page.getByRole("button",{name:"Disconnect"}).click();
  await expect(page.locator(".home-label")).toHaveCount(0);
  expect((await dbg(page,d=>d.tour())).wallet).toBeNull();
  holdings=[];
  await connect();
  await expect(page.getByTestId("your-house")).toContainText("No reported holdings");
  expect(await dbg(page,d=>d.you())).toBe(0);
  expect(errors).toEqual([]);
});

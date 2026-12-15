import {expect,test} from "@playwright/test";
test("daily edition works without a language service",async({request})=>{
  const res=await request.get("/api/almanac",{timeout:120000});
  expect(res.status()).toBe(200);
  const report=await res.json();
  expect(report.source).toBe("template");
  expect(report.prose).toContain("Newly ghosted");
  for(const path of ["/almanac","/embed/almanac"]){
    const page=await request.get(path);
    expect(page.status()).toBe(200);
    expect(await page.text()).toContain("GeckoTerminal");
  }
});

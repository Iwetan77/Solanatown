import type { Page } from "@playwright/test";

export type Debug = {
  info: () => { calls: number; triangles: number; buildings: number; villagers: number; particles: number };
  frameTimes: () => number[];
  buildings: () => Array<{ id: string; symbol: string; hot: boolean; ghost: boolean; heat: number | null; district: string }>;
  hottest: () => string | null;
  busiest: () => string | null;
  select: (id: string | null) => void;
  villagersNear: (id: string, r: number) => number;
  villagerCount: () => number;
  walkers: () => string[];
  stress: (n: number) => void;
  /** test-only: pad the scene to n houses with synthetic clones (live samples can dip below 300) */
  padBuildings: (n: number) => number;
  you: () => number;
  tour:()=>{wallet:string|null;targets:string[];route:{x:number;z:number}[]};
  door:(id:string)=>{x:number;z:number};
};

export async function openVillage(page: Page, query = ""): Promise<string[]> {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`/${query}`);
  await page.waitForFunction(() => (window as unknown as { __villageReady?: boolean }).__villageReady === true, null, { timeout: 150_000 });
  return errors;
}

export const dbg = <T>(page: Page, fn: (d: Debug) => T) =>
  page.evaluate(`(${fn.toString()})(window.__debug)`) as Promise<T>;

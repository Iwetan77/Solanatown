import { expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gzipSync } from "node:zlib";
import { openRecorder, localStore, type Store } from "@/server/recorder";
import { token } from "../helpers/tokens";
vi.mock("server-only", () => ({}));

function checkpoint(initial: Buffer | null = null): Store {
  return { name: "test", everyMs: 1_200_000, load: async () => initial, save: vi.fn(async bytes => { initial = bytes; }) };
}
it("keeps launches through the 30-day check, even across cold starts", async () => {
  const store = checkpoint();
  const rec = await openRecorder(store);
  const t = token({ageHours:0});
  const start = Date.parse(t.pool.createdAt!);
  const day = 86400000;
  rec.updateCohort([t],start);
  await rec.maybeFlush(start);
  const cold = await openRecorder(store);
  cold.observe([t], start + 60000);
  await cold.maybeFlush(start + 60000);
  expect(store.save).toHaveBeenCalledTimes(1);
  cold.updateCohort([t],start + 15*day);
  await cold.maybeFlush(start + 15*day);
  const later = await openRecorder(store);
  const due = later.dueOutsideSnapshot(new Set(), start + 30*day);
  expect(due).toHaveLength(1);
  later.evaluateMember(due[0]!, 1500, start + 30*day);
  expect(later.cohortMembers()[0]!.results["30d"]?.alive).toBe(true);
});
it("does not overwrite unreadable or incompatible checkpoints",async () => {
  const warn = vi.spyOn(console,"warn").mockImplementation(()=>{});
  try {
    for (const bytes of [Buffer.from("broken"),gzipSync('{"v":2}')]) {
      const store = checkpoint(bytes);
      const rec = await openRecorder(store);
      rec.observe([token()]);
      await rec.maybeFlush();
      expect(store.save).not.toHaveBeenCalled();
    }
  } finally { warn.mockRestore(); }
});
it("keeps legacy peaks and records five-minute measurements including explicit nulls", async () => {
  const dir = mkdtempSync(join(tmpdir(),"town-"));
  const file = join(dir,"archive.sqlite");
  const db = new DatabaseSync(file);
  try {
    db.exec("create table tokens(address text primary key, first_seen_at integer, first_liq real, peak_liq real)");
    const t = token({liquidityUsd:null,volume:{h24:null}});
    const now = Date.now();
    db.prepare("insert into tokens values(?,?,?,?)").run(t.address,now-10,100,5000);
    const store = await localStore(join(dir,"state.gz"),file);
    const rec = await openRecorder(store);
    rec.observe([t],now);
    rec.observe([t],now+299999);
    rec.observe([t],now+300000);
    await rec.maybeFlush(now+300000);
    const cold = await openRecorder(store);
    expect(cold.history([t.address]).get(t.address)?.peakLiq).toBe(5000);
    expect(db.prepare("select liq,vol24,holders from samples").all()).toEqual(Array(2).fill({liq:null,vol24:null,holders:null}));
  } finally { db.close(); rmSync(dir,{recursive:true,force:true}); }
});

import "server-only";
import type { Observation } from "@/almanac/facts";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { dueMarks, evaluate, type CohortMember } from "@/history/cohort";
import { GHOST } from "@/sim/config";
import type { TokenSnap } from "@/shared/types";

/**
 * Local SQLite recorder: liquidity/volume per token every RECORD_EVERY_MS, first-seen/peak liquidity
 * (for Ghost Town), and the launchpad survival cohort. Only what we actually observed is stored.
 */
const RECORD_EVERY_MS = 5 * 60_000;

type Db = Database.Database;
const g = globalThis as unknown as { __rec?: Recorder };

class Recorder {
  private db: Db;
  private lastRecord = 0;

  constructor(file = process.env.SOLANATOWN_DB ?? path.join(process.cwd(), "data", "solanatown.sqlite")) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new Database(file);
    this.db.pragma("journal_mode = WAL");
    this.db.exec(`
      create table if not exists editions (ts integer primary key, town text not null);
      create table if not exists meta (k text primary key, v text);
      create table if not exists tokens (address text primary key, symbol text, first_seen_at integer, first_liq real, peak_liq real);
      create table if not exists samples (ts integer, address text, liq real, vol24 real, holders integer, primary key (ts, address));
      create table if not exists cohort (pool text primary key, token text, symbol text, launchpad text, t0 integer, seen_at integer, results text);
    `);
    this.lastRecord=Number(this.meta("last_sample")??0);
    if (!this.meta("since")) this.setMeta("since", String(Date.now()));
  }

  meta(k: string): string | null {
    return (this.db.prepare("select v from meta where k=?").get(k) as { v: string } | undefined)?.v ?? null;
  }
  setMeta(k: string, v: string): void {
    this.db.prepare("insert into meta(k,v) values(?,?) on conflict(k) do update set v=excluded.v").run(k, v);
  }

  /** Update first-seen/peak on every snapshot (cheap), write a full sample every 5 minutes. */
  observe(tokens: TokenSnap[], now = Date.now()): void {
    const up = this.db.prepare(`insert into tokens(address,symbol,first_seen_at,first_liq,peak_liq) values(@a,@s,@t,@l,@l)
      on conflict(address) do update set peak_liq = coalesce(max(peak_liq,excluded.peak_liq),peak_liq,excluded.peak_liq)`);
    const sample = this.db.prepare("insert or ignore into samples(ts,address,liq,vol24,holders) values(?,?,?,?,?)");
    const doSample = now - this.lastRecord >= RECORD_EVERY_MS;
    this.db.transaction(() => {
      for (const t of tokens) {
        up.run({ a: t.address, s: t.symbol, t: now, l: t.liquidityUsd });
        if (doSample) sample.run(now, t.address, t.liquidityUsd, t.volume.h24, t.info?.holders ?? null);
      }
      if (doSample) {
        this.setMeta("snapshots", String(Number(this.meta("snapshots") ?? 0) + 1));
        this.setMeta("last_sample", String(now));
      }
    })();
    if (doSample) this.lastRecord = now;

  }

  history(addresses: string[]): Map<string, { firstSeenAt: string; firstSeenLiq: number | null; peakLiq: number | null }> {
    const out = new Map<string, { firstSeenAt: string; firstSeenLiq: number | null; peakLiq: number | null }>();
    const q = this.db.prepare("select first_seen_at, first_liq, peak_liq from tokens where address=?");
    for (const a of addresses) {
      const r = q.get(a) as { first_seen_at: number; first_liq: number | null; peak_liq: number | null } | undefined;
      if (r) out.set(a, { firstSeenAt: new Date(r.first_seen_at).toISOString(), firstSeenLiq: r.first_liq, peakLiq: r.peak_liq });
    }
    return out;
  }

  tracking(): { since: string | null; snapshots: number; tokens: number } {
    const since = this.meta("since");
    const n = (this.db.prepare("select count(*) as n from tokens").get() as { n: number }).n;
    return { since: since ? new Date(Number(since)).toISOString() : null, snapshots: Number(this.meta("snapshots") ?? 0), tokens: n };
  }

  /** Enroll pools younger than 24h at first sight; evaluate due marks with the liquidity seen now. */
  updateCohort(tokens: TokenSnap[], now: number): void {
    const get = this.db.prepare("select * from cohort where pool=?");
    const put = this.db.prepare("insert or replace into cohort(pool,token,symbol,launchpad,t0,seen_at,results) values(?,?,?,?,?,?,?)");
    this.db.transaction(() => {
      for (const t of tokens) {
        const row = get.get(t.pool.address) as { token: string; symbol: string; launchpad: string; t0: number; seen_at: number; results: string } | undefined;
        let m: CohortMember;
        if (!row) {
          if (t.ageHours === null || t.ageHours >= 24) continue; // only enroll launches we saw young
          const created = t.pool.createdAt ? Date.parse(t.pool.createdAt) : now;
          m = { pool: t.pool.address, token: t.address, symbol: t.symbol, launchpad: t.pool.dex ?? "unknown", t0: created, seenAt: now, results: {} };
        } else {
          m = { pool: t.pool.address, token: row.token, symbol: row.symbol, launchpad: row.launchpad, t0: row.t0, seenAt: row.seen_at, results: JSON.parse(row.results) as CohortMember["results"] };
        }
        const next = evaluate(m, now, t.liquidityUsd, GHOST.liquidityFloorUsd);
        put.run(next.pool, next.token, next.symbol, next.launchpad, next.t0, next.seenAt, JSON.stringify(next.results));
      }
    })();
  }

  comparison(current:Observation): Observation|null {
    const ts=Date.parse(current.at);
    const start=ts-86_400_000;
    const last=this.db.prepare("select max(ts) as ts from editions").get() as {ts:number|null};
    if(last.ts===null || ts-last.ts>=RECORD_EVERY_MS) this.db.prepare("insert or ignore into editions values(?,?)").run(ts,JSON.stringify(current));
    this.db.prepare("delete from editions where ts<?").run(start);
    const row=this.db.prepare("select town from editions where ts>=? and ts<? order by ts limit 1").get(start,ts) as {town:string}|undefined;
    return row ? JSON.parse(row.town) as Observation : null;
  }

  cohortMembers(): CohortMember[] {
    const rows = this.db.prepare("select * from cohort").all() as Array<{ pool: string; token: string; symbol: string; launchpad: string; t0: number; seen_at: number; results: string }>;
    return rows.map((r) => ({ pool: r.pool, token: r.token, symbol: r.symbol, launchpad: r.launchpad, t0: r.t0, seenAt: r.seen_at, results: JSON.parse(r.results) as CohortMember["results"] }));
  }

  /** Members not in the current snapshot still need evaluation when due: liquidity unknown -> fetched by caller. */
  dueOutsideSnapshot(present: Set<string>, now: number): CohortMember[] {
    return this.cohortMembers().filter((m) => !present.has(m.pool) && dueMarks(m,now).length>0);
  }

  evaluateMember(m: CohortMember, liq: number | null, now = Date.now()): void {
    const next = evaluate(m, now, liq, GHOST.liquidityFloorUsd);
    this.db.prepare("update cohort set results=? where pool=?").run(JSON.stringify(next.results), m.pool);
  }
}

export function recorder(): Recorder {
  if (!g.__rec) g.__rec = new Recorder();
  return g.__rec;
}

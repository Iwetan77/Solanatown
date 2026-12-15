import "server-only";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { State } from "./recorder";
import type { TokenSnap } from "@/shared/types";
import type { CohortMember } from "@/history/cohort";

/** Local five-minute samples remain queryable in the original database. */
export function openArchive(file: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`pragma busy_timeout=5000;
    create table if not exists samples (ts integer, address text, liq real, vol24 real, holders integer, primary key (ts, address));`);
  const put = db.prepare("insert or ignore into samples(ts,address,liq,vol24,holders) values(?,?,?,?,?)");
  return {
    sample(tokens: TokenSnap[], now: number) {
      db.exec("begin immediate");
      try {
        for (const t of tokens) put.run(now, t.address, t.liquidityUsd, t.volume.h24, t.info?.holders ?? null);
        db.exec("commit");
      } catch (err) {
        db.exec("rollback");
        throw err;
      }
    },
    /** Merge the pre-checkpoint tables once. Never modify the original observations. */
    restore(state: State) {
      const tables = new Set(db.prepare("select name from sqlite_master where type='table'").all().map(r => r.name));
      if (!tables.has("tokens")) return;
      for (const row of db.prepare(`select t.*, coalesce(max(s.ts),t.first_seen_at) as last_seen
        from tokens t left join samples s on s.address=t.address group by t.address`).all()) {
        const id = String(row.address);
        const old = state.tokens[id];
        const first = Number(row.first_seen_at);
        const peak = row.peak_liq as number | null;
        state.tokens[id] = [
          old && old[0] < first ? old[0] : first,
          old && old[0] < first ? old[1] : row.first_liq as number | null,
          old?.[2] == null ? peak : peak == null ? old[2] : Math.max(old[2], peak),
          Math.max(Number(row.last_seen), old?.[3] ?? 0),
        ];
      }
      if (tables.has("cohort")) for (const r of db.prepare("select * from cohort").all()) {
        const pool = String(r.pool);
        const prior: CohortMember = { pool, token: String(r.token), symbol: String(r.symbol), launchpad: String(r.launchpad),
          t0: Number(r.t0), seenAt: Number(r.seen_at), results: JSON.parse(String(r.results)) };
        state.cohort[pool] = { ...prior, results: { ...state.cohort[pool]?.results, ...prior.results } };
      }
      if (tables.has("editions")) {
        const editions = new Map(state.editions);
        for (const r of db.prepare("select ts,town from editions order by ts desc limit 25").all()) {
          if (!editions.has(Number(r.ts))) editions.set(Number(r.ts), JSON.parse(String(r.town)));
        }
        state.editions = [...editions].sort(([a],[b]) => a-b);
      }
      if (tables.has("meta")) {
        const since = db.prepare("select v from meta where k='since'").get()?.v;
        if (since) state.meta.since = String(Math.min(Number(since), Number(state.meta.since ?? Infinity)));
      }
      const samples = db.prepare("select count(distinct ts) as n, max(ts) as last from samples").get()!;
      state.meta.snapshots = String(Number(state.meta.snapshots ?? 0) + Number(samples.n));
      state.meta.last_sample = String(Math.max(Number(state.meta.last_sample ?? 0), Number(samples.last)));
    },
  };
}

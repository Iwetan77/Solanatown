import "server-only";
import type { Observation } from "@/almanac/facts";
import fs from "node:fs/promises";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { MARKS, dueMarks, evaluate, type CohortMember } from "@/history/cohort";
import { GHOST } from "@/sim/config";
import type { TokenInfoLite, TokenSnap, VillageSnapshot } from "@/shared/types";

/**
 * Recorder: first-seen and peak liquidity per token (for Ghost Town), the launchpad survival cohort,
 * hourly town observations for the Almanac, plus the last snapshot and loaded token metadata so a
 * cold start can show the town at once. Only what we actually observed is stored.
 *
 * It lives in memory and is saved as one gzipped JSON document: a local file in development, a
 * private Vercel Blob at most every 20 minutes, or memory only on Vercel without storage.
 */
const RECORD_EVERY_MS = 5 * 60_000;
const EDITION_EVERY_MS = 60 * 60_000;
const KEEP_TOKENS_MS = 14 * 86_400_000;
const KEEP_COHORT_MS = Math.max(...MARKS.map(m => m.ms)) + 7 * 86_400_000;
const KEEP_INFO_MS = 2 * 86_400_000;

/** [firstSeenAt, firstLiq, peakLiq, lastSeenAt] */
type TokenRow = [number, number | null, number | null, number];
export type State = {
  v: 1;
  meta: Record<string, string>;
  tokens: Record<string, TokenRow>;
  cohort: Record<string, CohortMember>;
  editions: Array<[number, Observation]>;
  info: Record<string, TokenInfoLite>;
  snapshot: VillageSnapshot | null;
};
const empty = (): State => ({ v: 1, meta: {}, tokens: {}, cohort: {}, editions: [], info: {}, snapshot: null });

export interface Store { sample?(tokens: TokenSnap[], now: number): void; name: string; everyMs: number; load(): Promise<Buffer | null>; save(data: Buffer): Promise<void> }

const BLOB_PATH = "solanatown/state-v1.json.gz";
function blobStore(): Store {
  let etag: string | undefined;
  return {
    name: "vercel-blob",
    everyMs: 20 * 60_000,
    async load() {
      const { get } = await import("@vercel/blob");
      const r = await get(BLOB_PATH, { access: "private", useCache: false });
      if (!r) return null;
      if (r.statusCode !== 200 || !r.stream) throw new Error("Unreadable checkpoint");
      etag = r.blob.etag;
      return Buffer.from(await new Response(r.stream).arrayBuffer());
    },
    async save(data) {
      const { put } = await import("@vercel/blob");
      const saved = await put(BLOB_PATH, data, { access: "private", allowOverwrite: !!etag, ifMatch: etag, addRandomSuffix: false, contentType: "application/gzip" });
      etag = saved.etag;
    },
  };
}
export async function localStore(file: string, database: string): Promise<Store> {
  const { openArchive } = await import("./archive");
  const archive = openArchive(database);
  return {
    name: "file",
    sample: archive.sample,
    everyMs: 60_000,
    async load() {
      let raw: Buffer | null = null;
      try { raw = await fs.readFile(file); }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
      const state = decode(raw);
      if (state.meta.archive !== "1") {
        archive.restore(state);
        state.meta.archive = "1";
      }
      return gzipSync(JSON.stringify(state));
    },
    async save(data) { await fs.mkdir(path.dirname(file), { recursive: true }); const tmp = file + "." + process.pid + ".tmp"; await fs.writeFile(tmp, data); await fs.rename(tmp, file); },
  };
}
const memoryStore: Store = { name: "memory", everyMs: Infinity, load: async () => null, save: async () => {} };

async function pickStore(): Promise<Store> {
  if (process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID) return blobStore();
  if (process.env.VERCEL) {
    console.warn("[recorder] no Blob store connected: history lasts only as long as this instance");
    return memoryStore;
  }
  return localStore(process.env.SOLANATOWN_STATE ?? path.join(process.cwd(), "data", "state.json.gz"),
    process.env.SOLANATOWN_DB ?? path.join(process.cwd(), "data", "solanatown.sqlite")).catch(() => {
      console.warn("[recorder] archive unavailable, using memory for this session");
      return memoryStore;
    });
}

class Recorder {
  private s: State;
  private lastFlush = 0;
  private dirty = false;
  constructor(private store: Store, loaded: State | null, private canWrite: boolean) {
    this.s = loaded ?? empty();
    if (!this.s.meta.since) this.s.meta.since = String(Date.now());
    // nothing stored yet: write the first snapshot as soon as there is one
    this.lastFlush = Number(this.meta("saved_at") ?? -Infinity);
  }

  meta(k: string): string | null { return this.s.meta[k] ?? null; }
  setMeta(k: string, v: string): void { this.s.meta[k] = v; this.dirty = true; }

  /** Update first-seen/peak on every snapshot; count a sample every 5 minutes. */
  observe(tokens: TokenSnap[], now = Date.now()): void {
    if (!tokens.length) return;
    for (const t of tokens) {
      const row = this.s.tokens[t.address];
      const liq = t.liquidityUsd;
      if (!row) this.s.tokens[t.address] = [now, liq, liq, now];
      else {
        if (liq !== null && (row[2] === null || liq > row[2])) row[2] = liq;
        row[3] = now;
      }
    }
    if (now - Number(this.meta("last_sample") ?? 0) >= RECORD_EVERY_MS) {
      this.store.sample?.(tokens, now);
      this.s.meta.snapshots = String(Number(this.meta("snapshots") ?? 0) + 1);
      this.s.meta.last_sample = String(now);
    }
    this.dirty = true;
  }

  history(addresses: string[]): Map<string, { firstSeenAt: string; firstSeenLiq: number | null; peakLiq: number | null }> {
    const out = new Map<string, { firstSeenAt: string; firstSeenLiq: number | null; peakLiq: number | null }>();
    for (const a of addresses) {
      const r = this.s.tokens[a];
      if (r) out.set(a, { firstSeenAt: new Date(r[0]).toISOString(), firstSeenLiq: r[1], peakLiq: r[2] });
    }
    return out;
  }

  tracking(): { since: string | null; snapshots: number; tokens: number } {
    const since = this.meta("since");
    return { since: since ? new Date(Number(since)).toISOString() : null, snapshots: Number(this.meta("snapshots") ?? 0), tokens: Object.keys(this.s.tokens).length };
  }

  /** Enroll pools younger than 24h at first sight; evaluate due marks with the liquidity seen now. */
  updateCohort(tokens: TokenSnap[], now: number): void {
    for (const t of tokens) {
      let m = this.s.cohort[t.pool.address];
      if (!m) {
        if (t.ageHours === null || t.ageHours >= 24) continue; // only enroll launches we saw young
        const created = t.pool.createdAt ? Date.parse(t.pool.createdAt) : now;
        m = { pool: t.pool.address, token: t.address, symbol: t.symbol, launchpad: t.pool.dex ?? "unknown", t0: created, seenAt: now, results: {} };
      }
      this.s.cohort[t.pool.address] = evaluate(m, now, t.liquidityUsd, GHOST.liquidityFloorUsd);
    }
    this.dirty = true;
  }

  /** Stores an hourly observation and returns the earliest one from the last 24 hours. */
  comparison(current: Observation): Observation | null {
    const ts = Date.parse(current.at);
    const start = ts - 86_400_000;
    const last = this.s.editions.at(-1)?.[0];
    if (last === undefined || ts - last >= EDITION_EVERY_MS) { this.s.editions.push([ts, current]); this.dirty = true; }
    this.s.editions = this.s.editions.filter(([t]) => t >= start - EDITION_EVERY_MS);
    const row = this.s.editions.find(([t]) => t >= start && t < ts);
    return row ? row[1] : null;
  }

  cohortMembers(): CohortMember[] { return Object.values(this.s.cohort); }

  /** Members not in the current snapshot still need evaluation when due: liquidity unknown -> fetched by caller. */
  dueOutsideSnapshot(present: Set<string>, now: number): CohortMember[] {
    return this.cohortMembers().filter((m) => !present.has(m.pool) && dueMarks(m, now).length > 0);
  }

  evaluateMember(m: CohortMember, liq: number | null, now = Date.now()): void {
    this.s.cohort[m.pool] = evaluate(m, now, liq, GHOST.liquidityFloorUsd);
    this.dirty = true;
  }

  storedSnapshot(): VillageSnapshot | null { return this.s.snapshot; }
  storedInfo(): Array<[string, TokenInfoLite]> { return Object.entries(this.s.info); }
  keepSnapshot(snapshot: VillageSnapshot, info: Map<string, TokenInfoLite>): void {
    this.s.snapshot = snapshot;
    const now = Date.now();
    this.s.info = {};
    for (const [a, v] of info) { const r = this.s.tokens[a]; if (r && now - r[3] < KEEP_INFO_MS) this.s.info[a] = v; }
    this.dirty = true;
  }

  /** Saves when the store's interval has passed (or nothing was stored yet). */
  async maybeFlush(now = Date.now()): Promise<void> {
    if (!Number.isFinite(this.store.everyMs) || !this.canWrite || !this.dirty || now - this.lastFlush < this.store.everyMs) return;
    for (const [a, r] of Object.entries(this.s.tokens)) if (now - r[3] > KEEP_TOKENS_MS) delete this.s.tokens[a];
    for (const [p, m] of Object.entries(this.s.cohort)) if (now - m.t0 > KEEP_COHORT_MS) delete this.s.cohort[p];
    this.s.meta.saved_at = String(now);
    this.lastFlush = now;
    this.dirty = false;
    try {
      await this.store.save(gzipSync(JSON.stringify(this.s)));
    } catch {
      this.dirty = true;
      console.warn(`[recorder] save to ${this.store.name} failed`);
    }
  }
}

const g = globalThis as unknown as { __rec?: Promise<Recorder> };

function decode(raw: Buffer | null): State {
  if (!raw) return empty();
  const state: State = JSON.parse(gunzipSync(raw).toString("utf8"));
  if (state.v !== 1 || !state.meta || !state.tokens || !state.cohort || !state.info ||
      !Array.isArray(state.editions) || (state.snapshot && !Array.isArray(state.snapshot.tokens))) {
    throw new Error("Invalid or incompatible recorder checkpoint");
  }
  return state;
}

export async function openRecorder(store: Store): Promise<Recorder> {
  try {
    return new Recorder(store, decode(await store.load()), true);
  } catch {
    // Couldn't read what is stored: run from memory and never overwrite it with less.
    console.warn(`[recorder] load from ${store.name} failed; not saving this session`);
    return new Recorder(store, null, false);
  }
}

export function recorder(): Promise<Recorder> {
  return (g.__rec ??= pickStore().then(openRecorder));
}

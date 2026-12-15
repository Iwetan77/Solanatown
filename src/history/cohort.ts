/**
 * Launchpad survival cohort, pure logic (no IO). A pool is enrolled when first seen; at each mark
 * (24h / 7d / 30d after the pool's creation-or-first-seen time) it is evaluated exactly once, using the
 * liquidity we observe at or after that mark. Never before the mark, never extrapolated.
 */
export const MARKS = [
  { id: "24h", ms: 24 * 3600_000 },
  { id: "7d", ms: 7 * 24 * 3600_000 },
  { id: "30d", ms: 30 * 24 * 3600_000 },
] as const;
export type MarkId = (typeof MARKS)[number]["id"];

export type CohortMember = {
  pool: string;
  token: string;
  symbol: string;
  launchpad: string; // dex id or launchpad name, "unknown" if not known
  t0: number; // ms: pool creation time if known, else first-seen time
  seenAt: number;
  results: Partial<Record<MarkId, { at: number; liq: number | null; alive: boolean }>>;
};

/** Marks that are due (t0 + mark <= now) and not yet evaluated. */
export function dueMarks(m: CohortMember, now: number): MarkId[] {
  return MARKS.filter((k) => m.t0 + k.ms <= now && m.results[k.id]?.liq==null).map((k) => k.id);
}

export function evaluate(m: CohortMember, now: number, liq: number | null, floorUsd: number): CohortMember {
  const due = dueMarks(m, now);
  if (!due.length || liq===null) return m;
  const results = { ...m.results };
  for (const id of due) results[id] = { at: now, liq, alive: liq !== null && liq >= floorUsd };
  return { ...m, results };
}

export type SurvivalRow = { mark: MarkId; launchpad: string; n: number; alive: number; rate: number | null };

/** Survival by launchpad and mark, counting only members actually evaluated at that mark. */
export function survival(members: CohortMember[]): SurvivalRow[] {
  const acc = new Map<string, SurvivalRow>();
  for (const m of members) {
    for (const k of MARKS) {
      const r = m.results[k.id];
      if (!r || r.liq===null) continue;
      for (const lp of [m.launchpad, "all"]) {
        const key = `${k.id}|${lp}`;
        const row = acc.get(key) ?? { mark: k.id, launchpad: lp, n: 0, alive: 0, rate: null };
        row.n++;
        if (r.alive) row.alive++;
        row.rate = row.alive / row.n;
        acc.set(key, row);
      }
    }
  }
  return [...acc.values()].sort((a, b) => a.mark.localeCompare(b.mark) || b.n - a.n);
}

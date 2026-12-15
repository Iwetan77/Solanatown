import "server-only";
import type { ZodType } from "zod";
import { CG_BASE, CG_HEADER, readCgEnv } from "./cgConfig";
import { TokenBucket } from "./limiter";

export class CgError extends Error {
  constructor(readonly status: number, readonly code: number | undefined, message: string) {
    super(message);
  }
}

type Entry = { at: number; ttl: number; value: unknown };

class CoinGeckoClient {
  readonly bucket: TokenBucket;
  private cache = new Map<string, Entry>();
  private inflight = new Map<string, Promise<unknown>>();
  private readonly cfg = readCgEnv();
  retries429 = 0;

  constructor() {
    this.bucket = new TokenBucket(this.cfg.rpm);
  }

  /** GET an onchain path, validated by `schema`, cached for `ttlMs`. Never logs or returns the key. */
  async get<T>(path: string, schema: ZodType<T>, ttlMs: number): Promise<T> {
    const hit = this.cache.get(path);
    if (hit && Date.now() - hit.at < hit.ttl) return hit.value as T;
    const running = this.inflight.get(path);
    if (running) return running as Promise<T>;
    const p = this.fetchValidated(path, schema)
      .then((v) => {
        this.cache.set(path, { at: Date.now(), ttl: ttlMs, value: v });
        if (this.cache.size > 5000) this.cache.delete(this.cache.keys().next().value!);
        return v;
      })
      .finally(() => this.inflight.delete(path));
    this.inflight.set(path, p);
    return p;
  }

  /** Stale value if present (used to keep serving during an outage). */
  peek<T>(path: string): T | undefined {
    return this.cache.get(path)?.value as T | undefined;
  }

  private async fetchValidated<T>(path: string, schema: ZodType<T>): Promise<T> {
    const url = `${CG_BASE[this.cfg.tier]}${path}`;
    for (let attempt = 0; ; attempt++) {
      await this.bucket.take();
      let res: Response;
      try {
        res = await fetch(url, { headers: { [CG_HEADER[this.cfg.tier]]: this.cfg.key, accept: "application/json" }, cache: "no-store" });
      } catch (e) {
        if (attempt < 2) { await sleep(500 * 2 ** attempt); continue; }
        throw new CgError(0, undefined, `network error for ${path}: ${(e as Error).message}`);
      }
      if (res.status === 429 && attempt < 4) {
        this.retries429++;
        const ra = Number(res.headers.get("retry-after"));
        await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 1000 * 2 ** attempt + Math.random() * 250);
        continue;
      }
      if (res.status >= 500 && attempt < 2) { await sleep(800 * 2 ** attempt); continue; }
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const st = (body as { status?: { error_code?: number; error_message?: string } } | null)?.status;
        throw new CgError(res.status, st?.error_code, st?.error_message ?? `HTTP ${res.status} for ${path}`);
      }
      const parsed = schema.safeParse(body);
      if (!parsed.success) throw new CgError(200, undefined, `schema drift for ${path.replace(/\?.*/, "")}: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`);
      return parsed.data;
    }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const g = globalThis as unknown as { __cg?: CoinGeckoClient };
export function cg(): CoinGeckoClient {
  if (!g.__cg) g.__cg = new CoinGeckoClient();
  return g.__cg;
}

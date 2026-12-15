/**
 * Token-bucket limiter for outbound CoinGecko calls.
 * capacity = burst size; refill = (rpm - capacity) per minute, so burst + refill can never exceed
 * `rpm` inside any rolling 60s window (a plain rpm refill would allow rpm + capacity). Also records every request timestamp so
 * the observed peak over any rolling 60s window can be asserted (scripts/smoke.ts).
 */
export class TokenBucket {
  private tokens: number;
  private last: number;
  private queue: Array<() => void> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly stamps: number[] = [];
  private readonly refillPerMin: number;
  peakPerMinute = 0;
  total = 0;

  constructor(
    readonly rpm: number,
    readonly capacity = Math.max(1, Math.floor(rpm / 10)),
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = capacity;
    this.last = now();
    this.refillPerMin = Math.max(1, rpm - capacity);
  }

  private refill(): void {
    const t = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.last) / 60000) * this.refillPerMin);
    this.last = t;
  }

  /** Non-blocking attempt; used by tests with a fake clock. */
  tryTake(): boolean {
    this.refill();
    if (this.tokens >= 1) {
      this.tokens -= 1;
      this.record();
      return true;
    }
    return false;
  }

  /** Resolves when a token is available (FIFO). */
  take(): Promise<void> {
    return new Promise((resolve) => {
      this.queue.push(resolve);
      this.pump();
    });
  }

  private pump(): void {
    if (this.timer) return;
    while (this.queue.length) {
      if (!this.tryTake()) {
        const wait = Math.ceil(((1 - this.tokens) / this.refillPerMin) * 60000);
        this.timer = setTimeout(() => { this.timer = null; this.pump(); }, Math.max(5, wait));
        return;
      }
      this.queue.shift()!();
    }
  }

  private record(): void {
    const t = this.now();
    this.total++;
    this.stamps.push(t);
    while (this.stamps.length && this.stamps[0]! <= t - 60000) this.stamps.shift();
    this.peakPerMinute = Math.max(this.peakPerMinute, this.stamps.length);
  }

  get pending(): number {
    return this.queue.length;
  }
}

type Options = {
  max: number;
  windowMs: number;
  now: () => number;
  maxKeys?: number;
};

type Entry = { count: number; resetAt: number };

// Fixed-window counter held in memory. Good for one server process only:
// with several instances each keeps its own counts (documented limitation).
export class RateLimiter {
  private readonly entries = new Map<string, Entry>();
  private readonly maxKeys: number;

  constructor(private readonly options: Options) {
    this.maxKeys = options.maxKeys ?? 10_000;
  }

  // Counts one attempt. Blocked attempts do not extend the window.
  hit(key: string): { allowed: boolean; retryAfterSeconds: number } {
    const now = this.options.now();
    let entry = this.entries.get(key);

    if (!entry || now >= entry.resetAt) {
      this.makeRoom(now);
      entry = { count: 0, resetAt: now + this.options.windowMs };
      this.entries.delete(key); // re-insert so the oldest keys stay first
      this.entries.set(key, entry);
    }

    entry.count += 1;
    return {
      allowed: entry.count <= this.options.max,
      retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }

  reset(key: string): void {
    this.entries.delete(key);
  }

  // Keeps memory bounded when someone floods the limiter with unique keys.
  private makeRoom(now: number): void {
    if (this.entries.size < this.maxKeys) return;
    for (const [key, entry] of this.entries) if (now >= entry.resetAt) this.entries.delete(key);
    while (this.entries.size >= this.maxKeys) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}

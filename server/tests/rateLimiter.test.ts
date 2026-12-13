import { describe, expect, it } from "vitest";
import { RateLimiter } from "../src/auth/rateLimiter.js";

function make(max: number, windowMs = 60_000, maxKeys?: number) {
  const clock = { now: 1_000_000 };
  const limiter = new RateLimiter({ max, windowMs, now: () => clock.now, ...(maxKeys ? { maxKeys } : {}) });
  return { clock, limiter };
}

describe("RateLimiter", () => {
  it("allows up to max, then blocks with a retry time", () => {
    const { limiter } = make(3);
    expect([1, 2, 3].map(() => limiter.hit("k").allowed)).toEqual([true, true, true]);
    const blocked = limiter.hit("k");
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(60);
  });

  it("counts each key separately", () => {
    const { limiter } = make(1);
    expect(limiter.hit("a").allowed).toBe(true);
    expect(limiter.hit("a").allowed).toBe(false);
    expect(limiter.hit("b").allowed).toBe(true);
  });

  it("allows again once the window has passed", () => {
    const { limiter, clock } = make(1, 60_000);
    limiter.hit("k");
    expect(limiter.hit("k").allowed).toBe(false);
    clock.now += 59_999;
    expect(limiter.hit("k").allowed).toBe(false);
    clock.now += 1;
    expect(limiter.hit("k").allowed).toBe(true);
  });

  it("does not extend the window when blocked attempts keep arriving", () => {
    const { limiter, clock } = make(1, 60_000);
    limiter.hit("k");
    for (let i = 0; i < 5; i++) {
      clock.now += 10_000;
      limiter.hit("k"); // blocked
    }
    clock.now += 10_000; // 60s after the first hit
    expect(limiter.hit("k").allowed).toBe(true);
  });

  it("reports the remaining wait, rounded up", () => {
    const { limiter, clock } = make(1, 60_000);
    limiter.hit("k");
    clock.now += 20_500;
    expect(limiter.hit("k").retryAfterSeconds).toBe(40);
  });

  it("reset clears a key", () => {
    const { limiter } = make(1);
    limiter.hit("k");
    limiter.reset("k");
    expect(limiter.hit("k").allowed).toBe(true);
  });

  it("stays within its key limit, dropping the oldest entries first", () => {
    const { limiter } = make(1, 60_000, 3);
    for (const key of ["a", "b", "c", "d"]) limiter.hit(key); // "a" is evicted
    expect(limiter.hit("d").allowed).toBe(false); // newest is still tracked
    expect(limiter.hit("a").allowed).toBe(true); // evicted, so it starts fresh
  });
});

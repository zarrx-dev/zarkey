import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOCK_MS,
  IDLE_FLOOR_MS,
  idleLimitMs,
  idleRemainingMs,
} from "./idle-lock";

describe("idleLimitMs", () => {
  it("uses the chosen time", () => {
    expect(idleLimitMs("1m")).toBe(60_000);
    expect(idleLimitMs("5m")).toBe(300_000);
    expect(idleLimitMs("15m")).toBe(900_000);
  });

  it("uses one minute for Not at all", () => {
    expect(idleLimitMs("0")).toBe(IDLE_FLOOR_MS);
  });

  it("falls back to the default for unreadable values", () => {
    expect(idleLimitMs("soon")).toBe(DEFAULT_LOCK_MS);
  });
});

describe("idleRemainingMs", () => {
  it("counts down from the last touch", () => {
    expect(idleRemainingMs(1000, 1000, 60_000)).toBe(60_000);
    expect(idleRemainingMs(1000, 31_000, 60_000)).toBe(30_000);
  });

  it("is zero or less once the limit has passed", () => {
    expect(idleRemainingMs(1000, 61_000, 60_000)).toBe(0);
    expect(idleRemainingMs(1000, 90_000, 60_000)).toBeLessThan(0);
  });
});

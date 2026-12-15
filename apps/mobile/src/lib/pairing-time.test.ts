import { describe, expect, it } from "vitest";
import {
  addHistoryEntry,
  addSite,
  endedAtFor,
  HISTORY_MAX,
  type HistoryEntry,
  SITES_MAX,
} from "./browser-history-logic";
import {
  DEFAULT_PAIRING_TIME,
  endTimeFor,
  isEnded,
  PAIRING_TIMES,
  pairingTimes,
  timeLeftLabel,
} from "./pairing-time";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe("pairingTimes", () => {
  it("is the normal list outside the dev variant", () => {
    expect(pairingTimes(false).map((t) => t.label)).toEqual([
      "30 min",
      "1 hour",
      "1 day",
      "1 week",
      "Never",
    ]);
  });

  it("starts with one minute in the dev variant", () => {
    const list = pairingTimes(true);
    expect(list.map((t) => t.label)).toEqual([
      "1 min",
      "30 min",
      "1 hour",
      "1 day",
      "1 week",
      "Never",
    ]);
    expect(list[0].ms).toBe(60_000);
    expect(DEFAULT_PAIRING_TIME.label).toBe("1 week");
  });
});

describe("endTimeFor", () => {
  it("adds the length to now", () => {
    expect(endTimeFor(PAIRING_TIMES[0], 1000)).toBe(1000 + 30 * MIN);
    expect(endTimeFor(DEFAULT_PAIRING_TIME, 1000)).toBe(1000 + 7 * DAY);
  });

  it("is null for never", () => {
    expect(endTimeFor(PAIRING_TIMES[4], 1000)).toBeNull();
  });

  it("defaults to one week", () => {
    expect(DEFAULT_PAIRING_TIME.label).toBe("1 week");
  });
});

describe("timeLeftLabel", () => {
  it("shows minutes under an hour", () => {
    expect(timeLeftLabel(59 * MIN, 0)).toBe("59 min");
    expect(timeLeftLabel(42 * MIN, 0)).toBe("42 min");
  });

  it("rounds minutes up, never showing 0 min while time is left", () => {
    expect(timeLeftLabel(59_500, 0)).toBe("1 min");
    expect(timeLeftLabel(1, 0)).toBe("1 min");
    expect(timeLeftLabel(MIN + 1, 0)).toBe("2 min");
  });

  it("does not say 60 min just under an hour", () => {
    expect(timeLeftLabel(59 * MIN + 30_000, 0)).toBe("59 min");
  });

  it("shows hours from one hour to under a day", () => {
    expect(timeLeftLabel(HOUR, 0)).toBe("1 h");
    expect(timeLeftLabel(23 * HOUR, 0)).toBe("23 h");
  });

  it("shows days from one day", () => {
    expect(timeLeftLabel(DAY, 0)).toBe("1 day");
    expect(timeLeftLabel(2 * DAY + HOUR, 0)).toBe("2 days");
  });

  it("is never negative", () => {
    expect(timeLeftLabel(0, 0)).toBe("0 min");
    expect(timeLeftLabel(100, 5000)).toBe("0 min");
  });
});

describe("isEnded", () => {
  it("ends at the end time", () => {
    expect(isEnded({ expiresAt: 1000 }, 999)).toBe(false);
    expect(isEnded({ expiresAt: 1000 }, 1000)).toBe(true);
    expect(isEnded({ expiresAt: 1000 }, 2000)).toBe(true);
  });

  it("never ends without an end time", () => {
    expect(isEnded({}, 1e15)).toBe(false);
    expect(isEnded({ expiresAt: null }, 1e15)).toBe(false);
  });
});

function entry(rid: string, endedAt: number): HistoryEntry {
  return {
    rid,
    name: rid,
    pairedAt: 0,
    endedAt,
    reason: "time",
    sites: [],
  };
}

describe("addSite", () => {
  it("keeps sites unique and in order", () => {
    expect(addSite(addSite([], "a.com"), "b.com")).toEqual(["a.com", "b.com"]);
    expect(addSite(["a.com", "b.com"], "a.com")).toEqual(["a.com", "b.com"]);
  });

  it("ignores an empty host and stops at the limit", () => {
    expect(addSite(["a.com"], "")).toEqual(["a.com"]);
    const full = Array.from({ length: SITES_MAX }, (_, i) => `s${i}.com`);
    expect(addSite(full, "new.com")).toEqual(full);
  });
});

describe("addHistoryEntry", () => {
  it("puts the newest first", () => {
    const list = addHistoryEntry([entry("a", 10)], entry("b", 20));
    expect(list.map((e) => e.rid)).toEqual(["b", "a"]);
  });

  it("keeps one entry per pairing", () => {
    const list = addHistoryEntry([entry("a", 10)], entry("a", 20));
    expect(list).toHaveLength(1);
    expect(list[0].endedAt).toBe(20);
  });

  it("keeps only the newest 50", () => {
    let list: HistoryEntry[] = [];
    for (let i = 0; i < HISTORY_MAX + 5; i++) {
      list = addHistoryEntry(list, entry(`r${i}`, i));
    }
    expect(list).toHaveLength(HISTORY_MAX);
    expect(list[0].rid).toBe(`r${HISTORY_MAX + 4}`);
    expect(list.some((e) => e.rid === "r0")).toBe(false);
  });
});

describe("endedAtFor", () => {
  it("uses the end time when the phone noticed late", () => {
    expect(endedAtFor("time", 1000, 5000)).toBe(1000);
  });

  it("uses now when the relay ended it before the end time", () => {
    expect(endedAtFor("time", 9000, 5000)).toBe(5000);
  });

  it("uses now for other reasons", () => {
    expect(endedAtFor("removed-in-browser", 1000, 5000)).toBe(5000);
  });

  it("uses now when there is no end time", () => {
    expect(endedAtFor("time", null, 5000)).toBe(5000);
    expect(endedAtFor("time", undefined, 5000)).toBe(5000);
  });
});

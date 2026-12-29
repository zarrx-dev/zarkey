import { describe, expect, it } from "vitest";
import {
  decide,
  parseChoices,
  SNOOZE_MS,
  type UpdateChoices,
} from "./app-update-logic";

const NOW = 1_800_000_000_000;

const update = {
  versionCode: 10,
  priority: 0,
  flexible: true,
  immediate: true,
  downloaded: false,
  inProgress: false,
};

const fresh: UpdateChoices = { snoozedAt: null, skippedVersionCode: null };

describe("decide", () => {
  it("offers nothing without an update or an allowed type", () => {
    expect(decide(null, fresh, NOW)).toBe("none");
    expect(decide({ ...update, flexible: false }, fresh, NOW)).toBe("none");
  });

  it("asks to restart once downloaded, before anything else", () => {
    const done = { ...update, downloaded: true, priority: 5 };
    expect(decide(done, { ...fresh, snoozedAt: NOW }, NOW)).toBe("restart");
  });

  it("forces priority 4 and 5 whatever was chosen", () => {
    const chosen = { snoozedAt: NOW, skippedVersionCode: 10 };
    expect(decide({ ...update, priority: 4 }, chosen, NOW)).toBe("critical");
    expect(decide({ ...update, priority: 5 }, chosen, NOW)).toBe("critical");
    expect(decide({ ...update, priority: 3 }, chosen, NOW)).toBe("none");
  });

  it("falls back to the dialog when immediate is not allowed", () => {
    const urgent = { ...update, priority: 5, immediate: false };
    expect(decide(urgent, fresh, NOW)).toBe("dialog");
  });

  it("does not offer an update that is already under way", () => {
    expect(decide({ ...update, inProgress: true }, fresh, NOW)).toBe("none");
  });

  it("stays quiet for three days after remind me later", () => {
    const later = { ...fresh, snoozedAt: NOW };
    expect(decide(update, later, NOW + SNOOZE_MS - 1)).toBe("none");
    expect(decide(update, later, NOW + SNOOZE_MS)).toBe("dialog");
  });

  it("does not keep the snooze when the clock was set back", () => {
    const later = { ...fresh, snoozedAt: NOW };
    expect(decide(update, later, NOW - 1000)).toBe("none");
    expect(decide(update, later, NOW - SNOOZE_MS)).toBe("dialog");
  });

  it("skips that version only", () => {
    const skipped = { ...fresh, skippedVersionCode: 10 };
    expect(decide(update, skipped, NOW)).toBe("none");
    expect(decide({ ...update, versionCode: 11 }, skipped, NOW)).toBe("dialog");
  });
});

describe("parseChoices", () => {
  it("reads what was stored and ignores the rest", () => {
    expect(parseChoices('{"snoozedAt":5,"skippedVersionCode":"7"}')).toEqual({
      snoozedAt: 5,
      skippedVersionCode: null,
    });
    expect(parseChoices("not json")).toEqual(fresh);
    expect(parseChoices("null")).toEqual(fresh);
  });
});

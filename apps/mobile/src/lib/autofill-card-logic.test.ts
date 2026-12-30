import { describe, expect, it } from "vitest";
import {
  CARD_SNOOZE_MS,
  cardTitle,
  decideCard,
  parseCardChoices,
} from "./autofill-card-logic";

const NOW = 2_000_000_000_000;
const none = parseCardChoices("{}");
const browser = (label: string, state: "on" | "off" | null) => ({
  packageName: `pkg.${label}`,
  label,
  state,
});
const chrome = browser("Chrome", "off");
const brave = browser("Brave", "off");

describe("autofill card", () => {
  it("offers autofill while it is off, whatever the browsers say", () => {
    expect(decideCard(false, [chrome], none, NOW)).toEqual({
      kind: "autofill",
    });
  });

  it("names only browsers that say they are off, once autofill is on", () => {
    const list = [chrome, browser("Edge", "on"), browser("Vivaldi", null)];
    expect(decideCard(true, list, none, NOW)).toEqual({
      kind: "browsers",
      browsers: [chrome],
    });
    expect(decideCard(true, [browser("Edge", null)], none, NOW)).toBeNull();
  });

  it("hides a card for 14 days after Not now, each on its own", () => {
    const choices = { ...none, autofillSnoozedAt: NOW };
    expect(decideCard(false, [], choices, NOW + 1)).toBeNull();
    expect(decideCard(false, [], choices, NOW + CARD_SNOOZE_MS)).not.toBeNull();
    expect(decideCard(true, [chrome], choices, NOW + 1)).not.toBeNull();
    const browsers = { ...none, browserSnoozedAt: NOW };
    expect(decideCard(true, [chrome], browsers, NOW + 1)).toBeNull();
  });

  it("ends a snooze when the clock is set far back", () => {
    const choices = { ...none, autofillSnoozedAt: NOW };
    expect(decideCard(false, [], choices, NOW - 60 * 60 * 1000)).not.toBeNull();
  });

  it("stops both cards after Never on the autofill card", () => {
    const choices = { ...none, autofillNever: true };
    expect(decideCard(false, [chrome], choices, NOW)).toBeNull();
    expect(decideCard(true, [chrome], choices, NOW)).toBeNull();
  });

  it("keeps Never on the browser card to the browsers named there", () => {
    const choices = { ...none, browserNever: [chrome.packageName] };
    expect(decideCard(true, [chrome, brave], choices, NOW)).toEqual({
      kind: "browsers",
      browsers: [brave],
    });
    expect(decideCard(false, [], choices, NOW)).not.toBeNull();
  });

  it("titles one, two and three browsers", () => {
    const title = (browsers: (typeof chrome)[]) =>
      cardTitle({ kind: "browsers", browsers });
    expect(title([chrome])).toBe("Fill passwords in Chrome");
    expect(title([chrome, brave])).toBe("Fill passwords in Chrome and Brave");
    expect(title([chrome, brave, browser("Edge", "off")])).toBe(
      "Fill passwords in Chrome, Brave and Edge",
    );
  });

  it("reads anything unreadable as not chosen", () => {
    expect(parseCardChoices("nonsense")).toEqual(none);
    expect(parseCardChoices('{"autofillNever":1,"browserNever":"x"}')).toEqual(
      none,
    );
  });
});

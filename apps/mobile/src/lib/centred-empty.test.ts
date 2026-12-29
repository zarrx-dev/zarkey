import { describe, expect, it } from "vitest";
import { centredEmptyPadding } from "./centred-empty";

const tall = { windowHeight: 900, messageHeight: 150 };

describe("centredEmptyPadding", () => {
  it("centres on the window when the list reaches the bottom", () => {
    const padding = centredEmptyPadding({ ...tall, top: 150, height: 750 });
    expect(padding).toBe(150);
    // The middle of what is left of the list is the middle of the window.
    expect(150 + (750 - padding) / 2).toBe(450);
  });

  it("counts what sits below the list", () => {
    const padding = centredEmptyPadding({ ...tall, top: 150, height: 660 });
    expect(padding).toBe(60);
    expect(150 + (660 - padding) / 2).toBe(450);
  });

  it("adds nothing when more is below than above", () => {
    expect(centredEmptyPadding({ ...tall, top: 100, height: 600 })).toBe(0);
  });

  it("centres above the keyboard", () => {
    const padding = centredEmptyPadding({
      ...tall,
      top: 100,
      height: 800,
      keyboardTop: 580,
    });
    expect(padding).toBe(320);
    expect(100 + (800 - padding) / 2).toBe((100 + 580) / 2);
  });

  it("ignores a keyboard that does not reach the list", () => {
    const list = { ...tall, top: 150, height: 600 };
    expect(centredEmptyPadding({ ...list, keyboardTop: 800 })).toBe(
      centredEmptyPadding(list),
    );
  });

  it("takes no more than the message leaves free in a short window", () => {
    const short = { windowHeight: 360, top: 150, height: 210 };
    expect(centredEmptyPadding({ ...short, messageHeight: 150 })).toBe(60);
    expect(centredEmptyPadding({ ...short, messageHeight: 260 })).toBe(0);
  });

  it("still clears the keyboard when the message does not fit above it", () => {
    expect(
      centredEmptyPadding({
        windowHeight: 400,
        top: 100,
        height: 300,
        keyboardTop: 180,
        messageHeight: 150,
      }),
    ).toBe(220);
  });
});

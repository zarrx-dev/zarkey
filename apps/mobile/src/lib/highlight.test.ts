import { describe, expect, it } from "vitest";
import { markParts } from "./highlight";

const marked = (text: string, words: string[]) =>
  markParts(text, words)
    .map((part) => (part.mark ? `[${part.text}]` : part.text))
    .join("");

describe("markParts", () => {
  it("marks every word, without case", () => {
    expect(marked("aws.amazon.com", ["AMAZON", "aws"])).toBe(
      "[aws].[amazon].com",
    );
  });

  it("joins words that overlap or touch", () => {
    expect(marked("amazon", ["ama", "azon", "maz"])).toBe("[amazon]");
    expect(marked("amazon", ["am", "az"])).toBe("[amaz]on");
  });

  it("leaves a title without a match as it is", () => {
    expect(marked("github.com", ["aws", ""])).toBe("github.com");
  });
});

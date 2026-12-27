import { describe, expect, it } from "vitest";

import { formatCredits } from "./credits";

describe("formatCredits", () => {
  it.each([
    [0, "0.0"],
    [1, "1.0"],
    [2.5, "2.5"],
    [0.15, "0.15"],
    [0.25, "0.25"],
    [0.25 / 2, "0.125"],
    [0.15 + 0.15 + 0.15, "0.45"],
  ] as const)("formats %s as %s", (credits, expected) => {
    expect(formatCredits(credits)).toBe(expected);
  });
});

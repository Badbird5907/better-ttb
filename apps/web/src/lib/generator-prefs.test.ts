import { describe, expect, it } from "vitest";

import { RULE_KIND_ORDER, createDefaultRule, summarizeRule } from "./generator-prefs";

describe("summarizeRule", () => {
  it("describes every rule's defaults in a few words", () => {
    expect(
      Object.fromEntries(
        RULE_KIND_ORDER.map((kind) => [kind, summarizeRule(createDefaultRule(kind))]),
      ),
    ).toEqual({
      "max-gap": "120 min",
      "max-walk": "12 min",
      "blocked-times": "none yet",
      "earliest-start": "09:00",
      "latest-end": "18:00",
      "days-off": "any 1",
      compactness: "compact",
      "lunch-break": "30 min, 12:00-14:00",
      "avoid-full-sections": null,
      "avoid-waitlist": null,
      "prefer-delivery": "In person",
      "prefer-instructor": "none yet",
    });
  });

  it("survives a saved time that isn't within a day", () => {
    const rule = createDefaultRule("earliest-start");

    expect(summarizeRule({ ...rule, millisofday: 86_400_000 } as typeof rule)).toBe("not set");
  });
});

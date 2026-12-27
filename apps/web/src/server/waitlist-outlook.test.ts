import { describe, expect, it } from "vitest";

import { daysToClose, outlookLevel, waitlistComparison } from "@/lib/waitlist-outlook";
import { demandSamples } from "./waitlist-outlook";

const section = (date: string, count: number) => [
  Date.parse(date + "T18:00:00Z") / 1000,
  { LEC0101: count, LEC0201: 0 },
];
const row = {
  session: "20259",
  waitlist_closed_at: Date.parse("2026-01-15T05:00:00Z") / 1000,
  days_json: JSON.stringify({
    "2025-12-20": section("2025-12-20", 110),
    "2025-12-21": section("2025-12-21", 101),
    "2026-01-14": section("2026-01-14", 94),
    "2026-01-15": section("2026-01-15", 65),
  }),
};

describe("winter waitlist outlook", () => {
  it("aligns observations to the queue cutoff and ignores the post-closure purge", () => {
    const left = daysToClose("2026-12-27");
    expect(left).toBe(24);
    expect(demandSamples(row, left)).toEqual([{ session: "20259", initial: 101, decline: 7 }]);
    expect(demandSamples(row, 8)).toEqual([]);
    expect(demandSamples(row, daysToClose("2027-01-20"))).toEqual([]);
    expect(demandSamples(row, daysToClose("2027-01-24"))).toEqual([]);
    expect(
      demandSamples({ ...row, waitlist_closed_at: row.waitlist_closed_at + 86400 * 6 }, left),
    ).toEqual([]);
  });

  it("compares the entered spot with similar-sized sections across at least two winters", () => {
    const samples = [
      { session: "20259", initial: 101, decline: 7 },
      { session: "20259", initial: 75, decline: 5 },
      { session: "20249", initial: 125, decline: -2 },
      { session: "20239", initial: 126, decline: 45 },
    ];
    expect(waitlistComparison(samples, 100, 5)).toEqual({
      hits: 2,
      total: 3,
      winters: 2,
      level: "limited",
    });
    expect(waitlistComparison(samples, 100, 7)?.hits).toBe(1);
    expect(waitlistComparison(samples, 100, 8)?.hits).toBe(0);
    expect(waitlistComparison(samples, 100, 0)).toBeNull();
    expect(waitlistComparison(samples, 100, 1.5)).toBeNull();
    expect(waitlistComparison(samples, 200, 2)).toBeNull();
    expect(
      waitlistComparison(
        samples.map((s) => ({ ...s, session: "20259" })),
        100,
        2,
      ),
    ).toBeNull();
  });

  it("rates the share of sections and leaves sparse history unrated", () => {
    expect(outlookLevel(9, 19)).toBe("medium");
    expect(outlookLevel(15, 20)).toBe("high");
    expect(outlookLevel(14, 20)).toBe("medium");
    expect(outlookLevel(6, 20)).toBe("medium");
    expect(outlookLevel(5, 20)).toBe("low");
    expect(outlookLevel(5, 5)).toBe("high");
    expect(outlookLevel(0, 5)).toBe("low");
    expect(outlookLevel(4, 4)).toBe("limited");
    expect(outlookLevel(0, 3)).toBe("limited");
  });

  it("never improves the rating for a later spot", () => {
    const samples = [60, 45, 30, 20, 10, -5].map((decline, i) => ({
      session: i % 2 ? "20259" : "20249",
      initial: 300,
      decline,
    }));
    const levels = [1, 20, 30, 46, 61].map((p) => waitlistComparison(samples, 300, p)?.level);
    expect(levels).toEqual(["high", "medium", "medium", "low", "low"]);
  });
});

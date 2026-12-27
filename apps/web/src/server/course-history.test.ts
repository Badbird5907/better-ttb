import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { offeringLabel } from "@/lib/course-history";
import { courseHistory, dropEstimate } from "./course-history";
import type { DailyEnrolment } from "./enrolment-history";
import { createLocalD1 } from "./local-d1";

function sample(day: string, enrolled: number | null, roster = "LEC0101"): DailyEnrolment {
  return {
    day,
    enrolled,
    roster,
    observed_at: Date.parse(day + "T12:00Z") / 1000,
    source: "archive",
    waitlist: null,
    capacity: null,
    combined_count: enrolled === null ? 140 : null,
  };
}

const fall = { session: "20269", sectionCode: "F" } as const;
const winter = { session: "20269", sectionCode: "S" } as const;
const today = "2026-12-27";
const start = sample("2026-09-23", 100);
const end = sample("2026-12-07", 80);

describe("course history", () => {
  it("excludes waitlists and observations outside the drop period", () => {
    const result = dropEstimate(
      [sample("2026-09-18", null), sample("2026-09-22", 109), start, end, sample("2026-12-14", 10)],
      fall,
      today,
      start.observed_at,
    );
    expect(result.estimate).toEqual({
      initial: 100,
      final: 80,
      start: start.day,
      end: end.day,
      provisional: false,
    });
  });

  it("distinguishes 0% from missing, growing, stale or incomparable counts", () => {
    expect(
      dropEstimate([start, { ...end, enrolled: 100 }], fall, today, null).estimate?.final,
    ).toBe(100);
    for (const days of [
      [],
      [start],
      [sample("2026-09-23", 0), end],
      [sample("2026-10-04", 125), end],
      [start, sample("2026-10-01", 90)],
      [start, { ...end, enrolled: 101 }],
      [start, sample("2026-09-25", 90, "LEC0201"), end],
    ]) {
      expect(dropEstimate(days, fall, today, null).estimate).toBeNull();
    }
  });

  it("uses the Jan 24 enrolment deadline and distinguishes in-progress full years", () => {
    const jan = sample("2027-01-25", 83);
    const feb = sample("2027-02-03", 72);
    expect(dropEstimate([start, jan, feb], winter, "2027-01-24", null).estimate).toBeNull();
    expect(dropEstimate([start, jan, feb], winter, feb.day, null).estimate).toMatchObject({
      initial: 83,
      final: 72,
      provisional: true,
    });
    expect(
      dropEstimate([start, jan, feb], { ...fall, sectionCode: "Y" }, feb.day, null).estimate,
    ).toMatchObject({ initial: 100, final: 72, provisional: true });
    expect(offeringLabel(winter)).toBe("Winter 2027");
    expect(offeringLabel({ ...winter, session: "20265" })).toBe("Jul–Aug 2026");
  });

  it("defaults to a previous winter, pages all dates, and honours explicit choices", async () => {
    const db = createLocalD1(
      ":memory:",
      fileURLToPath(new URL("../../migrations", import.meta.url)),
    );
    const days = Object.fromEntries(
      Array.from({ length: 110 }, (_, i) => {
        const time = Date.UTC(2025, 11, 14 + i, 12);
        return [new Date(time).toISOString().slice(0, 10), [time / 1000, { LEC0101: 200 - i }]];
      }),
    );
    await db
      .prepare(
        `
      INSERT INTO enrolment_archive VALUES ('CSC108H1','20259','S',1768449600,1768795200,?)
    `,
      )
      .bind(JSON.stringify(days))
      .run();
    await db
      .prepare(
        `
      INSERT INTO enrolment_snapshots VALUES ('CSC108H1','20269','S',?,?,'{"LEC0101":[100,30,100]}')
    `,
      )
      .bind(today, sample(today, 100).observed_at)
      .run();
    const past = await courseHistory(db, "CSC108H1", "S", null, today);
    expect(past?.selected.session).toBe("20259");
    expect(past?.points).toHaveLength(110);
    expect(past?.estimate).toMatchObject({ start: "2026-01-19", end: "2026-04-02" });
    const current = await courseHistory(db, "CSC108H1", "S", "20269S", today);
    expect(current?.points).toEqual([{ day: today, enrolled: 100, waitlist: 30, combined: null }]);
    expect(current?.estimate).toBeNull();
    expect(await courseHistory(db, "CSC108H1", "S", "20269F", today)).toBeNull();
    expect(await courseHistory(db, "UNKNOWN", "S", null, today)).toBeNull();
  });
});

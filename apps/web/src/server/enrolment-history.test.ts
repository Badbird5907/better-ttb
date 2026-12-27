import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { archiveSeries, importArchive } from "../../../../tools/enrolment-archive";
import { csc108Course } from "./__fixtures__/ttb-pageable-csc108";
import { insertSnapshots, readEnrolmentPage, snapshotRows, torontoDay } from "./enrolment-history";
import { createLocalD1 } from "./local-d1";

const dbForTest = () => createLocalD1(
  ":memory:",
  fileURLToPath(new URL("../../migrations", import.meta.url)),
);

const before = Date.parse("2026-09-18T03:30Z") / 1000;
const after = before + 3600;
const dates = {
  fallWaitlistClosed: before + 1800,
  fallEnrollmentEnd: after + 86400,
  winterWaitlistClosed: after + 10000000,
  winterEnrollmentEnd: after + 10100000,
};
const lecture = { meetingNumber: "LEC0101", createdAt: before, enrollmentLogs: [35, 30, 28] };
const archive = {
  code: "CSC108H1F",
  faculty: "ARTSC",
  timeIntervals: [before, after, after + 30],
  meetings: [lecture],
};

describe("enrolment history", () => {
  it("takes the first usable sample on each Toronto day and ignores synthetic zeros", () => {
    const series = archiveSeries({
      ...archive,
      meetings: [
        lecture,
        { meetingNumber: "LEC0201", createdAt: after, enrollmentLogs: [0, 2, 3] },
        { ...lecture, meetingNumber: "TUT0101" },
        { ...lecture, meetingNumber: "LEC0301", isCancelled: true },
      ],
    }, "20269", dates);
    expect(series?.days).toEqual({
      "2026-09-17": [before, { LEC0101: 35 }],
      "2026-09-18": [after, { LEC0101: 30, LEC0201: 2 }],
    });
    expect(torontoDay(Date.parse("2027-01-01T04:59Z") / 1000)).toBe("2026-12-31");
    expect(archiveSeries({ ...archive, code: "CSC108H1S" }, "20269", dates)?.closed)
      .toBe(dates.winterWaitlistClosed);
  });

  it("doesn't turn malformed, missing or sentinel counts into drops", () => {
    const series = (enrollmentLogs: number[]) => archiveSeries({
      ...archive, meetings: [{ ...lecture, enrollmentLogs }],
    }, "20269", dates);
    expect(series([1, 2])).toBeNull();
    expect(series([-2, -1, 0])?.days).toEqual({ "2026-09-18": [after + 30, { LEC0101: 0 }] });
    const course = structuredClone(csc108Course);
    course.sections[0]!.currentEnrolment = -1;
    expect(snapshotRows([course])).toEqual([]);
  });

  it("matches the archive session for winter, summer and year-long sections", () => {
    const course = structuredClone(csc108Course);
    const primary = course.sections[0]!;
    course.sections.push(
      { ...primary, teachMethod: "TUT", name: "TUT0101" },
      { ...primary, name: "LEC0301", cancelInd: "Y" },
    );
    const rows = snapshotRows([
      { ...course, sessions: ["20271"], sectionCode: "S" },
      { ...course, sessions: ["20265"], sectionCode: "F" },
      { ...course, sessions: ["20269", "20271"], sectionCode: "Y" },
      { ...course, cancelInd: "Y" },
    ]);
    expect(rows.map((r) => [r.session, r.term])).toEqual([["20269", "S"], ["20265", "F"], ["20269", "Y"]]);
    expect(rows[0]?.sections).toEqual({ LEC0101: [5, 0, 30] });
  });

  it("returns whole days across history pages with no duplicate lectures", async () => {
    const db = dbForTest();
    const days = Array.from({ length: 101 }, (_, i) => {
      // Midday keeps these fixtures on distinct dates across the DST change.
      const time = after + 12 * 3600 + i * 86400;
      return [torontoDay(time), [time, { LEC0101: 10, LEC0201: 12 }]];
    });
    const series = { ...archiveSeries(archive, "20269", dates)!, days: Object.fromEntries(days) };
    await db.prepare(importArchive).bind(JSON.stringify([series])).run();
    const offering = { code: "CSC108H1", session: "20269", sectionCode: "F" } as const;
    const page = await readEnrolmentPage(db, offering);
    expect(page.days).toHaveLength(100);
    expect(page.days[0]).toMatchObject({ enrolled: 22, waitlist: null });
    expect(page.nextDay).toBe(days[99]![0]);
    const next = await readEnrolmentPage(db, offering, page.nextDay!);
    expect(next.days).toMatchObject([{ day: days[100]![0], enrolled: 22 }]);
    expect(next.nextDay).toBeNull();
  });

  it("keeps waitlist demand separate and gives live data precedence on replay", async () => {
    const db = dbForTest();
    const series = archiveSeries(archive, "20269", dates)!;
    const save = (row: typeof series) => db.prepare(importArchive).bind(JSON.stringify([row])).run();
    await save(series);
    expect((await save(series)).meta.changes).toBe(0);
    const read = async () => (await db.prepare(
      "SELECT * FROM enrolment_history WHERE code='CSC108H1' ORDER BY day",
    ).all()).results;
    expect(await read()).toMatchObject([
      { enrolled: null, combined_count: 35, source: "archive" },
      { enrolled: 30, combined_count: null, source: "archive" },
    ]);
    await db.exec("INSERT INTO scrape_runs (id, status, lease_expires_at) VALUES (1, 'running', 'current')");
    const insert = (lease: string) => db.prepare(insertSnapshots).bind(
      torontoDay(after), after, JSON.stringify(snapshotRows([csc108Course])), 1, lease,
    ).run();
    expect((await insert("expired")).meta.changes).toBe(0);
    expect((await insert("current")).meta.changes).toBe(1);
    expect((await insert("current")).meta.changes).toBe(0);
    await save({ ...series, days: { "2026-09-19": [after + 86400, { LEC0101: 24 }] } });
    expect(await read()).toMatchObject([
      { enrolled: null, source: "archive" },
      { enrolled: 5, waitlist: 0, capacity: 30, section_name: "LEC0101", source: "ttb" },
      { enrolled: 24, source: "archive" },
    ]);
  });
});

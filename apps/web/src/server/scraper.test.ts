import type {
  Course,
  DivisionalEnrolmentIndicators,
  TtbPageableCourse,
  TtbPageableCoursesResponse,
} from "@better-ttb/shared";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

import { createLocalD1 } from "./local-d1";
import { getCatalogResponse, readCatalogManifest } from "./catalog-storage";
import {
  abandonActiveRun,
  runScheduledScrape,
  runScrapeChunk,
  type ScrapeRunRecord,
  type ScraperDatabase,
  type ScraperDeps,
  type ScraperKeyValue,
  type ScraperStatement,
} from "./scraper";
import { CATALOG_DIVISIONS, type TtbFetch } from "./ttb-client";
import { csc108Course } from "./__fixtures__/ttb-pageable-csc108";

describe("D1-backed catalog scraper", () => {
  it("keeps the last annual snapshot when a page repeats an ID or drops a division or term", async () => {
    const db = createLocalD1(":memory:", fileURLToPath(new URL("../../migrations", import.meta.url)));
    const kv = new MemoryKv();
    const sessions = ["20269", "20271", "20269-20271"];
    const courses = CATALOG_DIVISIONS.flatMap((code, i) => (["F", "S", "Y"] as const).map((term, j) => {
      const course = makeCourse(3 * i + j);
      course.faculty.code = code;
      course.sectionCode = term;
      return course;
    }));
    const scrape = (items: Course[]) => runScrapeChunk({ sessions }, {
      db, kv, fetchImpl: createPageFetch([makePage(items, items.length, 1)]),
    });
    expect((await scrape(courses)).status).toBe("complete");
    const first = await readCatalogManifest(kv, sessions, db);
    for (const items of [
      [...courses, courses[0]!],
      courses.filter(c => c.faculty.code !== "SCAR"),
      courses.filter(c => c.sectionCode !== "S"),
      courses.filter(c => c.sectionCode !== "Y"),
      [],
    ]) {
      expect((await scrape(items)).status).toBe("abandoned");
      expect(await readCatalogManifest(kv, sessions, db)).toEqual(first);
    }
    expect((await scrape(courses)).status).toBe("complete");
    expect((await readCatalogManifest(kv, sessions, db))?.previous).toEqual(first?.active);
  });

  it("records daily counts even for unchanged courses and publishes across D1 pages", async () => {
    const db = createLocalD1(":memory:", fileURLToPath(new URL("../../migrations", import.meta.url)));
    const kv = new MemoryKv();
    const courses = makeCourses(1, 501);
    const pages = Array.from({ length: 26 }, (_, page) =>
      makePage(courses.slice(page * 20, page * 20 + 20), courses.length, page + 1),
    );
    const deps = {
      db, kv, fetchImpl: createPageFetch(pages),
      sleep: async () => undefined,
      now: () => new Date("2026-07-11T03:59:00Z"),
    };
    const options = { sessions: ["20269"] };
    expect((await runScheduledScrape(options, deps))?.status).toBe("running");
    expect((await runScheduledScrape(options, deps))?.status).toBe("complete");
    const manifest = await readCatalogManifest(kv, options.sessions, db);
    const json = await gunzip(kv.binaryStore.get(manifest!.active.key)!);
    expect(manifest?.active.uncompressedBytes).toBe(new TextEncoder().encode(json).length);
    expect(JSON.parse(json).courses).toEqual(courses);

    courses[0]!.sections[0]!.currentEnrolment = 7;
    await runScrapeChunk({ ...options, maxPages: 1 }, deps);
    deps.now = () => new Date("2026-07-11T04:01:00Z");
    await runScrapeChunk({ ...options, maxPages: 1 }, {
      ...deps, fetchImpl: createPageFetch([makePage(courses.slice(0, 20), 501, 2)]),
    });
    const result = await db.prepare(
      "SELECT day, enrolled FROM enrolment_history WHERE code = 'CSC001H1' ORDER BY day",
    ).all();
    expect(result.results).toEqual([
      { day: "2026-07-10", enrolled: 5 },
      { day: "2026-07-11", enrolled: 7 },
    ]);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM enrolment_snapshots").first("n")).toBe(521);
  });

  it.each([true, false])("rejects a late KV writer after lease takeover (reset %s)", async (reset) => {
    const db = createLocalD1(":memory:", fileURLToPath(new URL("../../migrations", import.meta.url)));
    const kv = new MemoryKv();
    const sessions = ["20269"];
    const deps = {
      db, kv, fetchImpl: createPageFetch([makePage(makeCourses(1, 2), 2, 1)]),
      now: () => new Date("2026-07-10T12:00:00Z"),
    };
    const put = kv.put.bind(kv);
    vi.spyOn(kv, "put").mockImplementationOnce(async (key, value) => {
      const later = () => new Date("2026-07-10T12:03:00Z");
      if (reset) expect(await abandonActiveRun(db, sessions, later())).toBe("abandoned");
      const successor = await runScrapeChunk({ sessions }, {
        ...deps, now: later, fetchImpl: createPageFetch([makePage(makeCourses(1, 5), 5, 1)]),
      });
      expect(successor.status).toBe("complete");
      await put(key, value);
    });
    expect((await runScrapeChunk({ sessions }, deps)).status).toBe("busy");
    const response = await getCatalogResponse(kv, sessions, new Request("https://example.test/api/catalog"), db);
    expect(response?.headers.get("etag")).toBe(reset ? 'W/"catalog-2"' : 'W/"catalog-1"');
    expect(await response?.json()).toMatchObject({ total: reset ? 5 : 2, scrapedAt: "2026-07-10T12:03:00.000Z" });
    expect(kv.binaryStore.size).toBe(1);
  });

  it("abandons an invalidated page without losing the snapshot or counting a failure", async () => {
    const db = createLocalD1(":memory:", fileURLToPath(new URL("../../migrations", import.meta.url)));
    const kv = new MemoryKv();
    const sessions = ["20269"];
    const deps = {
      db, kv, fetchImpl: createPageFetch([makePage(makeCourses(1, 2), 2, 1)]),
      now: () => new Date("2026-07-10T12:00:00Z"),
      sleep: async () => undefined,
    };
    await runScheduledScrape({ sessions }, deps);
    const first = await readCatalogManifest(kv, sessions, db);
    const now = () => new Date("2026-07-10T17:00:00Z");
    const result = await runScheduledScrape({ sessions }, {
      ...deps, now, fetchImpl: createPageFetch([
        makePage(makeCourses(1, 20), 25, 1), makePage([], 0, 2),
      ]),
    });
    expect(result).toMatchObject({ status: "abandoned", cursor: null });
    expect(await db.prepare("SELECT status, failure_count FROM scrape_runs WHERE id = 2").first())
      .toEqual({ status: "abandoned", failure_count: 0 });
    expect(await readCatalogManifest(kv, sessions, db)).toEqual(first);
    expect((await runScheduledScrape({ sessions }, { ...deps, now }))?.status).toBe("complete");
    const latest = await readCatalogManifest(kv, sessions, db);
    expect(latest?.previous).toEqual(first?.active);
    expect(latest?.active.etag).toBe("catalog-3");
  });

  it("retries a short page without publishing a truncated catalogue", async () => {
    const sessions = ["20269"];
    const db = new MemoryD1();
    const kv = new MemoryKv();
    const deps = makeDeps(db, kv, createPageFetch([
      makePage(makeCourses(1, 12), 25, 1),
    ]));
    await expect(runScrapeChunk({ sessions }, deps)).rejects.toThrow("Incomplete timetable page 1");
    expect(db.runs.get(1)?.pages_done).toBe(0);
    expect(kv.binaryStore.size).toBe(0);
    const retry = await runScrapeChunk({ sessions, maxPages: 2 }, {
      ...deps,
      fetchImpl: createPageFetch([
        makePage(makeCourses(1, 20), 25, 1),
        makePage(makeCourses(21, 5), 25, 2),
      ]),
    });
    expect(retry.status).toBe("complete");
    expect(db.courses.size).toBe(25);
  });

  it.each([5, 20, 0])(
    "retries publication without fetching another page for a total of %i courses",
    async (total) => {
      const sessions = ["20269"];
      const db = new MemoryD1();
      const kv = new MemoryKv();
      const courses = makeCourses(1, total);
      const fetchImpl = vi.fn(createPageFetch([makePage(courses, total, 1)]));
      const deps = makeDeps(db, kv, fetchImpl);
      vi.spyOn(kv, "put").mockRejectedValueOnce(new Error("KV unavailable"));

      await expect(runScrapeChunk({ sessions }, deps)).rejects.toThrow("KV unavailable");
      expect(db.runs.get(1)).toMatchObject({
        status: "running",
        pages_done: 1,
        total_courses: total,
        lease_expires_at: null,
      });

      expect(await runScrapeChunk({ sessions }, deps)).toEqual({
        status: "complete",
        pagesDone: 0,
        total,
        cursor: null,
      });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(db.runs.get(1)?.status).toBe("complete");
      const manifest = await readCatalogManifest(kv, sessions, db);
      const json = await gunzip(kv.binaryStore.get(manifest!.active.key)!);
      expect(JSON.parse(json).courses).toEqual(courses);
    },
  );

  it("resumes a leased run and publishes a compressed catalog", async () => {
    const sessions = ["20269"];
    const db = new MemoryD1();
    const kv = new MemoryKv();
    const fetchImpl = createPageFetch([
      makePage(makeCourses(1, 20), 25, 1),
      makePage(makeCourses(21, 5), 25, 2),
    ]);
    const deps = makeDeps(db, kv, fetchImpl);

    const first = await runScrapeChunk({ sessions, maxPages: 1 }, deps);
    expect(first.status).toBe("running");
    expect(first.cursor).toMatchObject({ page: 2, total: 25, runId: 1 });
    expect(db.runs.get(1)?.pages_done).toBe(1);

    const second = await runScrapeChunk({ sessions, maxPages: 1 }, deps);
    expect(second.status).toBe("complete");
    expect(db.runs.get(1)?.status).toBe("complete");

    const manifest = await readCatalogManifest(kv, sessions, db);
    expect(manifest?.active).toMatchObject({ total: 25, encoding: "gzip" });
    const compressed = kv.binaryStore.get(manifest!.active.key);
    expect(compressed?.byteLength).toBeGreaterThan(0);
    const catalog = JSON.parse(await gunzip(compressed!)) as {
      courses: Course[];
      total: number;
    };
    expect(catalog.total).toBe(25);
    expect(catalog.courses).toHaveLength(25);
  });

  it("skips a scheduled run until the refresh interval after the prior run started", async () => {
    const db = new MemoryD1();
    const kv = new MemoryKv();
    db.seedRun({
      status: "complete",
      sessions: "20269",
      started_at: "2026-07-10T12:00:00.000Z",
      finished_at: "2026-07-10T18:00:00.000Z",
    });
    const fetchImpl: TtbFetch = async () => {
      throw new Error("Fresh scheduled scrape should not fetch");
    };
    const result = await runScheduledScrape(
      { sessions: ["20269"] },
      makeDeps(db, kv, fetchImpl, "2026-07-10T15:59:59.000Z"),
    );
    expect(result).toBeNull();
  });

  it("starts the next scheduled run at the exact refresh-interval boundary", async () => {
    const db = new MemoryD1();
    const kv = new MemoryKv();
    db.seedRun({
      status: "complete",
      sessions: "20269",
      started_at: "2026-07-10T12:00:00.000Z",
      finished_at: "2026-07-10T18:00:00.000Z",
    });
    const result = await runScheduledScrape(
      { sessions: ["20269"], maxPages: 1 },
      makeDeps(
        db,
        kv,
        createPageFetch([makePage([makeCourse(1)], 1, 1)]),
        "2026-07-10T16:00:00.000Z",
      ),
    );
    expect(result?.status).toBe("complete");
  });

  it("blocks automatic replacement after two recent failed runs", async () => {
    const db = new MemoryD1();
    db.seedRun({
      status: "failed",
      sessions: "20269",
      started_at: "2026-07-10T13:00:00.000Z",
    });
    db.seedRun({
      status: "failed",
      sessions: "20269",
      started_at: "2026-07-11T11:00:00.000Z",
    });
    const result = await runScheduledScrape(
      { sessions: ["20269"] },
      makeDeps(
        db,
        new MemoryKv(),
        async () => {
          throw new Error("Blocked scrape should not fetch");
        },
        "2026-07-11T12:00:00.000Z",
      ),
    );
    expect(result?.status).toBe("blocked");
  });

  it("returns busy when another invocation holds the run lease", async () => {
    const db = new MemoryD1();
    const kv = new MemoryKv();
    db.seedRun({
      status: "running",
      sessions: "20269",
      lease_expires_at: "2026-07-10T13:00:00.000Z",
    });
    const result = await runScrapeChunk(
      { sessions: ["20269"] },
      makeDeps(db, kv, createPageFetch([])),
    );
    expect(result.status).toBe("busy");
  });

  it("recovers when concurrent invocations race to create the active run", async () => {
    const db = new MemoryD1();
    const kv = new MemoryKv();
    let activeReads = 0;
    let releaseReads!: () => void;
    const readsReady = new Promise<void>((resolve) => {
      releaseReads = resolve;
    });
    db.beforeActiveRunRead = async () => {
      activeReads += 1;
      if (activeReads === 2) {
        releaseReads();
      }
      if (activeReads <= 2) {
        await readsReady;
      }
    };

    let releaseFetch!: (response: Response) => void;
    const fetchImpl: TtbFetch = async () =>
      await new Promise<Response>((resolve) => {
        releaseFetch = resolve;
      });
    const first = runScrapeChunk(
      { sessions: ["20269"], maxPages: 1 },
      makeDeps(db, kv, fetchImpl),
    );
    const second = runScrapeChunk(
      { sessions: ["20269"], maxPages: 1 },
      makeDeps(db, kv, fetchImpl),
    );

    const busy = await Promise.race([first, second]);
    expect(busy.status).toBe("busy");
    releaseFetch(createPageResponse(makePage([makeCourse(1)], 1, 1)));
    const results = await Promise.all([first, second]);
    expect(results.map((result) => result.status).sort()).toEqual([
      "busy",
      "complete",
    ]);
    expect([...db.runs.values()].filter((run) => run.status === "complete")).toHaveLength(
      1,
    );
  });

  it("refuses a reset while a live lease is held unless it is forced", async () => {
    const db = new MemoryD1();
    const run = db.seedRun({
      status: "running",
      sessions: "20269",
      lease_expires_at: "2026-07-10T13:00:00.000Z",
    });

    expect(
      await abandonActiveRun(
        db,
        ["20269"],
        new Date("2026-07-10T12:00:00.000Z"),
      ),
    ).toBe("leased");
    expect(run.status).toBe("running");
    expect(
      await abandonActiveRun(
        db,
        ["20269"],
        new Date("2026-07-10T12:00:00.000Z"),
        true,
      ),
    ).toBe("abandoned");
    expect(run.status).toBe("abandoned");
  });

  it("does not commit a page after its scrape ownership is revoked", async () => {
    const db = new MemoryD1();
    const fetchImpl: TtbFetch = async () => {
      const run = db.runs.get(1)!;
      run.status = "abandoned";
      run.lease_expires_at = null;
      return createPageResponse(makePage([makeCourse(1)], 1, 1));
    };

    const result = await runScrapeChunk(
      { sessions: ["20269"], maxPages: 1 },
      makeDeps(db, new MemoryKv(), fetchImpl),
    );
    expect(result.status).toBe("busy");
    expect(db.courses.size).toBe(0);
  });

  it("passes a timeout signal to every upstream page request", async () => {
    let signal: AbortSignal | null = null;
    const fetchImpl: TtbFetch = async (_input, init) => {
      signal = init?.signal as AbortSignal;
      return createPageResponse(makePage([makeCourse(1)], 1, 1));
    };
    const result = await runScrapeChunk(
      { sessions: ["20269"], maxPages: 1 },
      makeDeps(new MemoryD1(), new MemoryKv(), fetchImpl),
    );
    expect(result.status).toBe("complete");
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it("keeps page upserts idempotent by course id", async () => {
    const db = new MemoryD1();
    const duplicate = makeCourse(1);
    const result = await runScrapeChunk(
      { sessions: ["20269"], maxPages: 1 },
      makeDeps(
        db,
        new MemoryKv(),
        createPageFetch([makePage([duplicate, structuredClone(duplicate)], 2, 1)]),
      ),
    );
    expect(result.status).toBe("complete");
    expect(db.courses.size).toBe(1);
  });

  it("leaves updated_at alone when a re-scraped course is byte-identical", async () => {
    const db = new MemoryD1();
    const run = db.seedRun({
      started_at: "2026-07-10T12:00:00.000Z",
      status: "running",
    });
    const unchanged = makeCourse(1);
    db.courses.set(
      unchanged.id,
      storedCourseRow(unchanged, {
        scrapeRunId: 99,
        updatedAt: "2026-07-09T09:00:00.000Z",
        liveRefreshedAt: null,
      }),
    );

    const result = await runScrapeChunk(
      { sessions: ["20269"], maxPages: 1 },
      makeDeps(
        db,
        new MemoryKv(),
        createPageFetch([makePage([structuredClone(unchanged)], 1, 1)]),
        "2026-07-10T13:00:00.000Z",
      ),
    );

    expect(result.status).toBe("complete");
    const row = db.courses.get(unchanged.id);
    // A moved updated_at would republish this course through the delta feed
    // even though nothing about it changed.
    expect(row?.updated_at).toBe("2026-07-09T09:00:00.000Z");
    // The run still claims it, so the published artifact stays complete.
    expect(row?.scrape_run_id).toBe(run.id);
  });

  it("moves updated_at when a re-scraped course's enrolment changed", async () => {
    const db = new MemoryD1();
    db.seedRun({ started_at: "2026-07-10T12:00:00.000Z", status: "running" });
    const stale = makeCourse(1);
    stale.sections[0]!.currentEnrolment = 10;
    db.courses.set(
      stale.id,
      storedCourseRow(stale, {
        scrapeRunId: 99,
        updatedAt: "2026-07-09T09:00:00.000Z",
        liveRefreshedAt: null,
      }),
    );
    const fresh = structuredClone(stale) as Course;
    fresh.sections[0]!.currentEnrolment = 11;

    const result = await runScrapeChunk(
      { sessions: ["20269"], maxPages: 1 },
      makeDeps(
        db,
        new MemoryKv(),
        createPageFetch([makePage([fresh], 1, 1)]),
        "2026-07-10T13:00:00.000Z",
      ),
    );

    expect(result.status).toBe("complete");
    expect(db.courses.get(stale.id)?.updated_at).toBe("2026-07-10T13:00:00.000Z");
  });

  it("preserves a detailed refresh completed after the scrape run started", async () => {
    const db = new MemoryD1();
    const kv = new MemoryKv();
    const run = db.seedRun({
      started_at: "2026-07-10T12:00:00.000Z",
      status: "running",
    });
    const bulk = makeCourse(1);
    bulk.sections[0]!.currentEnrolment = 10;
    const detailed = structuredClone(bulk) as Course;
    detailed.sections[0]!.currentEnrolment = 99;
    detailed.sections[0]!.meetingTimes[0]!.building.buildingRoomNumber = "1220";
    db.courses.set(
      detailed.id,
      storedCourseRow(detailed, {
        scrapeRunId: 99,
        updatedAt: "2026-07-10T12:30:00.000Z",
        liveRefreshedAt: "2026-07-10T12:30:00.000Z",
      }),
    );

    const result = await runScrapeChunk(
      { sessions: ["20269"], maxPages: 1 },
      makeDeps(
        db,
        kv,
        createPageFetch([makePage([bulk], 1, 1)]),
        "2026-07-10T13:00:00.000Z",
      ),
    );

    expect(result.status).toBe("complete");
    const row = db.courses.get(detailed.id);
    expect(row?.scrape_run_id).toBe(run.id);
    expect(row?.live_refreshed_at).toBe("2026-07-10T12:30:00.000Z");
    expect((JSON.parse(row!.data_json) as Course).sections[0]?.currentEnrolment).toBe(
      99,
    );
    const manifest = await readCatalogManifest(kv, ["20269"], db);
    const catalog = JSON.parse(
      await gunzip(kv.binaryStore.get(manifest!.active.key)!),
    ) as { courses: Course[] };
    expect(catalog.courses[0]?.sections[0]?.meetingTimes[0]?.building.buildingRoomNumber).toBe(
      "1220",
    );
  });

  it("accepts a later scrape payload and clears an older live freshness marker", async () => {
    const db = new MemoryD1();
    const bulk = makeCourse(1);
    bulk.sections[0]!.currentEnrolment = 10;
    const oldDetailed = structuredClone(bulk) as Course;
    oldDetailed.sections[0]!.currentEnrolment = 99;
    db.courses.set(
      oldDetailed.id,
      storedCourseRow(oldDetailed, {
        scrapeRunId: 99,
        updatedAt: "2026-07-10T12:30:00.000Z",
        liveRefreshedAt: "2026-07-10T12:30:00.000Z",
      }),
    );

    const result = await runScrapeChunk(
      { sessions: ["20269"], maxPages: 1 },
      makeDeps(
        db,
        new MemoryKv(),
        createPageFetch([makePage([bulk], 1, 1)]),
        "2026-07-10T13:00:00.000Z",
      ),
    );

    expect(result.status).toBe("complete");
    const row = db.courses.get(oldDetailed.id);
    expect(row?.live_refreshed_at).toBeNull();
    expect((JSON.parse(row!.data_json) as Course).sections[0]?.currentEnrolment).toBe(
      10,
    );
  });

  it("denies the legacy lease query on released and expired combined checkpoints", async () => {
    const db = createLocalD1(":memory:", fileURLToPath(new URL("../../migrations", import.meta.url)));
    const sessions = ["20269"];
    const kv = new MemoryKv();
    const courses = [
      ...makeCourses(1, 20),
      { ...makeCourse(21), faculty: { code: "APSC", name: "Engineering" } },
    ];
    const deps = {
      db, kv,
      fetchImpl: createPageFetch([
        makePage(courses.slice(0, 20), 21, 1),
        makePage(courses.slice(20), 21, 2),
      ]),
      now: () => new Date("2026-07-10T12:00:00Z"),
    };
    const first = await runScrapeChunk({ sessions, maxPages: 1 }, deps);
    const runId = first.cursor!.runId;

    // The deployed ARTSC-only Worker attempts this exact UPDATE after reading
    // the active row. No RETURNING row means it exits busy before fetching.
    const attemptedAt = "2026-07-10T12:03:00.000Z";
    const legacyClaim = db.prepare(`UPDATE scrape_runs
      SET lease_expires_at = ?, last_attempt_at = ?
      WHERE id = ? AND status = 'running'
        AND (lease_expires_at IS NULL OR lease_expires_at <= ?)
      RETURNING *`).bind("2026-07-10T12:05:00.000Z", attemptedAt, runId, attemptedAt);
    expect(await legacyClaim.first()).toBeNull();

    await db.prepare(`UPDATE scrape_runs SET lease_expires_at = ?,
      lease_generation = lease_generation + 1 WHERE id = ?`)
      .bind("2026-07-10T12:02:00Z", runId).run();
    expect(await legacyClaim.first()).toBeNull();
    expect(await db.prepare("SELECT pages_done, lease_expires_at FROM scrape_runs WHERE id = ?")
      .bind(runId).first()).toEqual({ pages_done: 1, lease_expires_at: "2026-07-10T12:02:00Z" });

    deps.now = () => new Date(attemptedAt);
    expect((await runScrapeChunk({ sessions }, deps)).status).toBe("complete");
    const manifest = await readCatalogManifest(kv, sessions, db);
    const catalog = JSON.parse(await gunzip(kv.binaryStore.get(manifest!.active.key)!));
    expect(catalog.courses).toEqual(courses);
  });

  it("finishes an old ARTSC pass before requesting the combined catalog from page one", async () => {
    const db = createLocalD1(":memory:", fileURLToPath(new URL("../../migrations", import.meta.url)));
    await db.prepare(`INSERT INTO scrape_runs (started_at, pages_done, status, sessions)
      VALUES ('2026-07-10T11:00:00Z', 1, 'running', '20269')`).run();
    const requests: unknown[] = [];
    const engineering = { ...makeCourse(2), faculty: { code: "APSC", name: "Engineering" } };
    const kv = new MemoryKv();
    const fetchImpl: TtbFetch = async (_, init) => {
      const body = JSON.parse(String(init.body));
      requests.push({ divisions: body.divisions, page: body.page });
      return createPageResponse(body.page === 2
        ? makePage([makeCourse(1)], 21, 2)
        : makePage([makeCourse(1), engineering], 2, 1));
    };
    const deps = { db, kv, fetchImpl };
    await runScrapeChunk({ sessions: ["20269"] }, deps);
    await runScrapeChunk({ sessions: ["20269"] }, deps);
    expect(requests).toEqual([
      { divisions: ["ARTSC"], page: 2 },
      { divisions: ["ARTSC", "APSC", "ERIN", "SCAR"], page: 1 },
    ]);
    const manifest = await readCatalogManifest(kv, ["20269"], db);
    const catalog = JSON.parse(await gunzip(kv.binaryStore.get(manifest!.active.key)!));
    expect(catalog.courses).toEqual([makeCourse(1), engineering]);
  });

  it("accumulates divisional indicators between chunks", async () => {
    const db = new MemoryD1();
    const kv = new MemoryKv();
    const fetchImpl = createPageFetch(
      [
        makePage(makeCourses(1, 20), 25, 1),
        makePage(makeCourses(21, 5), 25, 2),
      ],
      [
        { ARTSC: [{ code: "P", name: "Priority" }] },
        { APSC: [{ code: "R", name: "Reserved" }] },
      ],
    );
    const deps = makeDeps(db, kv, fetchImpl);
    await runScrapeChunk({ sessions: ["20269"], maxPages: 1 }, deps);
    await runScrapeChunk({ sessions: ["20269"], maxPages: 1 }, deps);
    const manifest = await readCatalogManifest(kv, ["20269"], db);
    const catalog = JSON.parse(
      await gunzip(kv.binaryStore.get(manifest!.active.key)!),
    ) as { divisionalEnrolmentIndicators: DivisionalEnrolmentIndicators };
    expect(catalog.divisionalEnrolmentIndicators).toEqual({
      ARTSC: [{ code: "P", name: "Priority" }],
      APSC: [{ code: "R", name: "Reserved" }],
    });
  });
});

function makeDeps(
  db: MemoryD1,
  kv: MemoryKv,
  fetchImpl: TtbFetch,
  now = "2026-07-10T12:00:00.000Z",
): ScraperDeps {
  return {
    db,
    kv,
    fetchImpl,
    sleep: async () => undefined,
    now: () => new Date(now),
  };
}

function makePage(courses: Course[], total: number, page: number): TtbPageableCourse {
  return { courses, total, page, pageSize: 20, direction: "asc" };
}

function makeCourses(start: number, count: number): Course[] {
  return Array.from({ length: count }, (_, index) => makeCourse(start + index));
}

function makeCourse(index: number): Course {
  const course = structuredClone(csc108Course) as Course;
  course.id = `course-${index}`;
  course.code = `CSC${String(index).padStart(3, "0")}H1`;
  course.name = `Course ${index}`;
  return course;
}

function createPageFetch(
  pages: TtbPageableCourse[],
  indicators: DivisionalEnrolmentIndicators[] = [],
): TtbFetch {
  return async (_input, init) => {
    const requestedPage = JSON.parse(String(init?.body)) as { page: number };
    const page = pages.find((candidate) => candidate.page === requestedPage.page);
    if (!page) {
      throw new Error(`Unexpected fetch for page ${requestedPage.page}`);
    }
    const indicator = indicators[requestedPage.page - 1];
    const response: TtbPageableCoursesResponse = {
      payload: {
        pageableCourse: page,
        ...(indicator ? { divisionalEnrolmentIndicators: indicator } : {}),
      },
      status: [],
    };
    return Response.json(response);
  };
}

function createPageResponse(page: TtbPageableCourse): Response {
  return Response.json({
    payload: { pageableCourse: page },
    status: [],
  } satisfies TtbPageableCoursesResponse);
}

class MemoryKv implements ScraperKeyValue {
  readonly store = new Map<string, string>();
  readonly binaryStore = new Map<string, ArrayBuffer>();

  async get(key: string): Promise<string | null>;
  async get(key: string, type: "arrayBuffer"): Promise<ArrayBuffer | null>;
  async get(key: string, type?: "arrayBuffer"): Promise<string | ArrayBuffer | null> {
    if (type === "arrayBuffer") {
      return this.binaryStore.get(key) ?? null;
    }
    return this.store.get(key) ?? null;
  }

  async put(key: string, value: string | ArrayBuffer): Promise<void> {
    if (typeof value === "string") {
      this.store.set(key, value);
    } else {
      this.binaryStore.set(key, value);
    }
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
    this.binaryStore.delete(key);
  }
}

interface StoredCourseRow {
  id: string;
  code: string;
  section_code: string;
  session: string;
  name: string;
  department: string;
  data_json: string;
  updated_at: string;
  scrape_run_id: number;
  live_refreshed_at: string | null;
  live_refresh_claimed_at: string | null;
}

class MemoryD1 implements ScraperDatabase {
  readonly courses = new Map<string, StoredCourseRow>();
  readonly runs = new Map<number, ScrapeRunRecord>();
  beforeActiveRunRead?: () => Promise<void>;
  private nextRunId = 1;

  prepare(query: string): ScraperStatement {
    return new MemoryStatement(this, query, []);
  }

  async batch<T = unknown>(statements: ScraperStatement[]): Promise<D1Result<T>[]> {
    const results: D1Result<T>[] = [];
    for (const statement of statements) {
      results.push(await statement.run<T>());
    }
    return results;
  }

  seedRun(partial: Partial<ScrapeRunRecord>): ScrapeRunRecord {
    const id = this.nextRunId++;
    const row: ScrapeRunRecord = {
      id,
      started_at: "2026-07-10T12:00:00.000Z",
      finished_at: null,
      pages_done: 0,
      total_pages: null,
      status: "running",
      sessions: "20269",
      total_courses: null,
      last_attempt_at: null,
      last_progress_at: null,
      failure_count: 0,
      last_error: null,
      lease_expires_at: null,
      trigger_source: "manual",
      indicators_json: null,
      divisions: "ARTSC",
      ...partial,
    };
    this.runs.set(id, row);
    return row;
  }
}

class MemoryStatement implements ScraperStatement {
  constructor(
    private readonly db: MemoryD1,
    private readonly query: string,
    private readonly values: unknown[],
  ) {}

  bind(...values: unknown[]): ScraperStatement {
    return new MemoryStatement(this.db, this.query, values);
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    const query = this.normalized;
    if (query.startsWith("SELECT * FROM scrape_runs WHERE sessions = ? AND status = 'running'")) {
      await this.db.beforeActiveRunRead?.();
      return (this.findRuns(String(this.values[0]), "running")[0] ?? null) as T | null;
    }
    if (query.startsWith("SELECT catalog_manifest FROM scrape_runs")) {
      return (this.findRuns(String(this.values[0]), "complete").find((run) => run.catalog_manifest) ?? null) as T | null;
    }
    if (query.startsWith("SELECT * FROM scrape_runs WHERE sessions = ? AND status = 'complete'")) {
      return (this.findRuns(String(this.values[0]), "complete")[0] ?? null) as T | null;
    }
    if (query.startsWith("SELECT COUNT(*) AS count FROM scrape_runs")) {
      const sessions = String(this.values[0]);
      const cutoff = String(this.values[1]);
      const count = [...this.db.runs.values()].filter(
        (run) => run.sessions === sessions && run.status === "failed" && run.started_at >= cutoff,
      ).length;
      return { count } as T;
    }
    if (query.startsWith("INSERT INTO scrape_runs")) {
      const sessions = String(this.values[1]);
      if (this.findRuns(sessions, "running").length > 0) {
        throw new Error("UNIQUE constraint failed: scrape_runs.sessions");
      }
      return this.db.seedRun({
        started_at: String(this.values[0]),
        sessions,
        trigger_source: String(this.values[2]),
        divisions: String(this.values[3]),
      }) as T;
    }
    if (query.startsWith("UPDATE scrape_runs SET lease_expires_at = ?, last_attempt_at = ?")) {
      const run = this.db.runs.get(Number(this.values[2]));
      const comparison = String(this.values[3]);
      const renewing = query.includes("AND lease_expires_at = ?");
      const unavailable = renewing
        ? run?.lease_expires_at !== comparison
        : Boolean(run?.lease_expires_at && run.lease_expires_at > comparison);
      if (!run || run.status !== "running" || unavailable) {
        return null;
      }
      run.lease_expires_at = String(this.values[0]);
      run.last_attempt_at = String(this.values[1]);
      return run as T;
    }
    if (query.startsWith("UPDATE scrape_runs SET failure_count = failure_count + 1")) {
      const run = this.db.runs.get(Number(this.values[5]));
      if (
        !run ||
        run.status !== "running" ||
        run.lease_expires_at !== String(this.values[6])
      ) {
        return null;
      }
      run.failure_count += 1;
      run.last_error = String(this.values[0]);
      run.last_attempt_at = String(this.values[1]);
      run.lease_expires_at = null;
      if (run.failure_count >= Number(this.values[2])) {
        run.status = "failed";
        run.finished_at = String(this.values[4]);
      }
      return { failure_count: run.failure_count, status: run.status } as T;
    }
    if (query.startsWith("UPDATE scrape_runs SET status = 'abandoned'")) {
      const sessions = String(this.values[1]);
      const force = Number(this.values[2]) === 1;
      const now = String(this.values[3]);
      const run = this.findRuns(sessions, "running")[0];
      if (!run || (!force && run.lease_expires_at && run.lease_expires_at > now)) {
        return null;
      }
      run.status = "abandoned";
      run.finished_at = String(this.values[0]);
      run.lease_expires_at = null;
      return { id: run.id } as T;
    }
    if (query.startsWith("SELECT id FROM scrape_runs")) {
      const run = this.db.runs.get(Number(this.values[0]));
      return (run &&
      run.status === "running" &&
      run.lease_expires_at === String(this.values[1])
        ? { id: run.id }
        : null) as T | null;
    }
    throw new Error(`Unsupported first query: ${query}`);
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const query = this.normalized;
    if (query.startsWith("INSERT INTO enrolment_snapshots")) {
      // Exercised against SQLite in the snapshot integration test.
      return d1Result<T>([], 0);
    }
    if (query.startsWith("INSERT INTO courses")) {
      const run = this.db.runs.get(Number(this.values[9]));
      if (
        !run ||
        run.status !== "running" ||
        run.lease_expires_at !== String(this.values[10])
      ) {
        return d1Result<T>([], 0);
      }
      const existing = this.db.courses.get(String(this.values[0]));
      const runStartedAt = String(this.values[11]);
      const preserveLive = Boolean(
        existing?.live_refreshed_at &&
          existing.live_refreshed_at >= runStartedAt,
      );
      const row: StoredCourseRow = {
        id: String(this.values[0]),
        code: String(this.values[1]),
        section_code: String(this.values[2]),
        session: String(this.values[3]),
        name: preserveLive ? existing!.name : String(this.values[4]),
        department: preserveLive
          ? existing!.department
          : String(this.values[5]),
        data_json: preserveLive
          ? existing!.data_json
          : String(this.values[6]),
        updated_at:
          preserveLive || existing?.data_json === String(this.values[6])
            ? existing!.updated_at
            : String(this.values[7]),
        scrape_run_id: Number(this.values[8]),
        live_refreshed_at: preserveLive
          ? existing!.live_refreshed_at
          : null,
        live_refresh_claimed_at: existing?.live_refresh_claimed_at ?? null,
      };
      this.db.courses.set(row.id, row);
      return d1Result<T>([], 1);
    }
    if (query.startsWith("UPDATE scrape_runs SET pages_done = ?")) {
      const run = this.requireRun(Number(this.values[5]));
      if (
        run.status !== "running" ||
        run.lease_expires_at !== String(this.values[6])
      ) {
        return d1Result<T>([], 0);
      }
      run.pages_done = Number(this.values[0]);
      run.total_pages = Number(this.values[1]);
      run.total_courses = Number(this.values[2]);
      run.last_progress_at = String(this.values[3]);
      run.failure_count = 0;
      run.last_error = null;
      run.indicators_json = this.values[4] === null ? null : String(this.values[4]);
      return d1Result<T>([], 1);
    }
    if (query.startsWith("UPDATE scrape_runs SET finished_at = ?, pages_done = ?")) {
      const run = this.requireRun(Number(this.values[4]));
      if (
        run.status !== "running" ||
        run.lease_expires_at !== String(this.values[5])
      ) {
        return d1Result<T>([], 0);
      }
      run.finished_at = String(this.values[0]);
      run.pages_done = Number(this.values[1]);
      run.total_pages = Number(this.values[2]);
      run.catalog_manifest = this.values[3] as string | null;
      run.status = "complete";
      run.lease_expires_at = null;
      return d1Result<T>([], 1);
    }
    if (query.startsWith("UPDATE scrape_runs SET lease_expires_at = NULL WHERE id = ?")) {
      const run = this.requireRun(Number(this.values[0]));
      if (
        run.status !== "running" ||
        run.lease_expires_at !== String(this.values[1])
      ) {
        return d1Result<T>([], 0);
      }
      run.lease_expires_at = null;
      return d1Result<T>([], 1);
    }
    throw new Error(`Unsupported run query: ${query}`);
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const query = this.normalized;
    if (query.startsWith("WITH candidates AS")) {
      const sessions = String(this.values[0]);
      const runId = Number(this.values[1]);
      return d1Result(
        [...this.db.courses.values()]
          .filter((row) => row.session === sessions && row.scrape_run_id === runId)
          .map((row) => row as T),
      );
    }
    if (query.startsWith("SELECT * FROM scrape_runs WHERE sessions = ?")) {
      return d1Result(this.findRuns(String(this.values[0])) as T[]);
    }
    throw new Error(`Unsupported all query: ${query}`);
  }

  private findRuns(sessions: string, status?: string): ScrapeRunRecord[] {
    return [...this.db.runs.values()]
      .filter((run) => run.sessions === sessions && (!status || run.status === status))
      .sort((left, right) => right.started_at.localeCompare(left.started_at));
  }

  private requireRun(id: number): ScrapeRunRecord {
    const run = this.db.runs.get(id);
    if (!run) throw new Error(`Missing run ${id}`);
    return run;
  }

  private get normalized(): string {
    return this.query.replace(/\s+/g, " ").trim();
  }
}

function storedCourseRow(
  course: Course,
  options: {
    scrapeRunId: number;
    updatedAt: string;
    liveRefreshedAt: string | null;
  },
): StoredCourseRow {
  return {
    id: course.id,
    code: course.code,
    section_code: course.sectionCode,
    session: "20269",
    name: course.name,
    department: course.department.name,
    data_json: JSON.stringify(course),
    updated_at: options.updatedAt,
    scrape_run_id: options.scrapeRunId,
    live_refreshed_at: options.liveRefreshedAt,
    live_refresh_claimed_at: null,
  };
}

function d1Result<T = unknown>(results: T[] = [], changes = 0): D1Result<T> {
  return {
    success: true,
    meta: {
      duration: 0,
      size_after: 0,
      rows_read: results.length,
      rows_written: 0,
      last_row_id: 0,
      changed_db: false,
      changes,
    },
    results,
  };
}

async function gunzip(value: ArrayBuffer): Promise<string> {
  const stream = new Blob([value]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).text();
}

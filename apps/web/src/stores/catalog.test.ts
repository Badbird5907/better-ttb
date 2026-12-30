import { gzipSync } from "node:zlib";
import type { Course, DivisionalEnrolmentIndicators } from "@better-ttb/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";
import { CourseRefreshRequestError, useCatalogStore } from "./catalog";

const catalogCache = vi.hoisted(() => new Map<string, unknown>());

vi.mock("@/lib/idb", () => ({
  getCatalogCache: async (key: string) => catalogCache.get(key) ?? null,
  putCatalogCache: async (entry: { key: string }) => {
    catalogCache.set(entry.key, structuredClone(entry));
  },
}));

function makeArtifact(
  indicators?: DivisionalEnrolmentIndicators | unknown,
): Record<string, unknown> {
  const artifact: Record<string, unknown> = {
    sessions: ["20269"],
    scrapedAt: "2026-07-10T12:00:00.000Z",
    total: 1,
    courses: [csc108Course as Course],
  };

  if (indicators !== undefined) {
    artifact.divisionalEnrolmentIndicators = indicators;
  }

  return artifact;
}

function stubFetch(impl: (input: RequestInfo | URL) => Promise<Response>): void {
  vi.stubGlobal("fetch", impl);
}

function mockCatalogFetch(artifact: Record<string, unknown>): void {
  stubFetch(async (input) => {
    if (String(input).includes("/api/catalog/updates")) {
      return Response.json({
        sessions: artifact.sessions,
        courses: [],
        nextCursor: { updatedAt: artifact.scrapedAt, id: "" },
        hasMore: false,
      });
    }
    return new Response(JSON.stringify(artifact), {
      status: 200,
      headers: { "Content-Type": "application/json", ETag: '"run-1"' },
    });
  });
}

function resetStore(): void {
  useCatalogStore.setState({
    status: "idle",
    catalog: null,
    etag: null,
    error: null,
    sessionsKey: null,
    departments: [],
    levels: [],
    divisionalEnrolmentIndicators: {},
    lastCheckedAt: null,
    deltaCursor: null,
  });
}

describe("catalog store", () => {
  beforeEach(() => {
    catalogCache.clear();
    resetStore();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("presents a single full-year PEY placement and keeps other Engineering offerings", async () => {
    const placement: Course = {
      ...csc108Course,
      faculty: { code: "APSC", name: "Engineering" },
      code: "PEY400Y1",
      sectionCode: "Y",
      sections: [{ ...csc108Course.sections[0]!, name: "PRA0101", meetingTimes: [] }],
    };
    mockCatalogFetch({
      ...makeArtifact(),
      courses: [
        { ...placement, id: "fall", sessions: ["20269"] },
        { ...placement, id: "winter", sessions: ["20271"] },
        { ...placement, id: "design", code: "ECE496Y1", sessions: ["20269", "20271"] },
      ],
    });
    await useCatalogStore.getState().loadCatalog(["20269"]);
    expect(useCatalogStore.getState().catalog).toMatchObject({
      total: 2,
      courses: [
        { code: "PEY400Y1", sessions: ["20269", "20271"] },
        { code: "ECE496Y1" },
      ],
    });

    const fullYear = useCatalogStore.getState().catalog!.courses[0]!;
    stubFetch(async () => Response.json({
      course: { ...fullYear, name: "Updated placement", sessions: ["20269"] },
      updatedAt: "2026-07-10T13:00:00.000Z",
      cached: true,
    }));
    await useCatalogStore.getState().refreshCourse(fullYear);
    const expected = { name: "Updated placement", sessions: ["20269", "20271"] };
    expect(useCatalogStore.getState().catalog?.courses[0]).toMatchObject(expected);
    expect(catalogCache.get("v2:20269")).toMatchObject({
      body: { courses: [expected, { code: "ECE496Y1" }] },
    });
  });

  it("loads Engineering alongside a live Arts & Science preview and refreshes its rooms", async () => {
    const engineering = structuredClone(csc108Course);
    engineering.code = "AER210H1";
    engineering.id = "engineering";
    engineering.faculty = { code: "APSC", name: "Engineering" };
    const section = engineering.sections[0]!;
    const meeting = section.meetingTimes[0]!;
    section.meetingTimes = ["WB", "MB"].map((buildingCode) => ({
      ...meeting,
      building: { ...meeting.building, buildingCode },
    }));
    vi.stubEnv("VITE_PREVIEW_CATALOG", "/extra.json");
    stubFetch(async (input) => {
      const path = String(input);
      if (path === "/extra.json") return Response.json({ ...makeArtifact(), courses: [engineering] });
      if (path.startsWith("/api/catalog/updates")) {
        return Response.json({
          sessions: ["20269"], courses: [], hasMore: false,
          nextCursor: { updatedAt: "2026-07-10T12:00:00.000Z", id: "" },
        });
      }
      if (path.startsWith("/api/course/")) {
        return path.includes("?sectionCode=")
          ? Response.json({ payload: { courses: [{ ...engineering, name: "New title" }] } })
          : new Response(null, { status: 404 });
      }
      return Response.json(makeArtifact());
    });
    await useCatalogStore.getState().loadCatalog(["20269"]);
    const catalog = () => useCatalogStore.getState().catalog!;
    expect(catalog().courses.map((course) => course.code)).toEqual(["AER210H1", "CSC108H1"]);
    expect(catalog().courses[0]!.sections[0]!.meetingTimes).toHaveLength(1);
    await useCatalogStore.getState().refreshCourse(engineering);
    expect(catalog().courses[0]!.name).toBe("New title");
    expect(catalog().courses[0]!.sections[0]!.meetingTimes).toHaveLength(1);
  });

  it("adds gzipped campus offerings to an already combined St. George catalog", async () => {
    vi.stubEnv("VITE_PREVIEW_CATALOG", "/campus-preview.json.gz");
    const artifact = makeArtifact();
    const campus = { ...csc108Course, id: "utm", code: "CSC108H5", faculty: { code: "ERIN", name: "UTM" } };
    stubFetch(async input => {
      if (String(input).endsWith(".gz")) {
        return new Response(gzipSync(JSON.stringify({ ...artifact, courses: [campus] })));
      }
      if (String(input).includes("/api/catalog/updates")) return Response.json({
        sessions: artifact.sessions, courses: [], hasMore: false,
        nextCursor: { updatedAt: artifact.scrapedAt, id: "" },
      });
      return Response.json({ ...artifact, courses: [csc108Course,
        { ...csc108Course, id: "eng", code: "AER210H1", faculty: { code: "APSC", name: "Engineering" } },
      ] });
    });
    await useCatalogStore.getState().loadCatalog(["20269"]);
    expect(useCatalogStore.getState().catalog?.courses.map(c => c.code)).toEqual(["AER210H1", "CSC108H1", "CSC108H5"]);
  });

  it("skips the supplement when the published snapshot already covers all campuses", async () => {
    vi.stubEnv("VITE_PREVIEW_CATALOG", "/extra.json");
    const artifact = makeArtifact();
    const engineering = {
      ...csc108Course, id: "live", code: "AER210H1",
      faculty: { code: "APSC", name: "Engineering" },
    };
    const preview = vi.fn();
    let first = true;
    stubFetch(async (input) => {
      if (String(input) === "/extra.json") return preview();
      if (String(input).includes("/api/catalog/updates")) return Response.json({
        sessions: artifact.sessions, courses: [], hasMore: false,
        nextCursor: { updatedAt: artifact.scrapedAt, id: "" },
      });
      if (!first) return new Response(null, { status: 304 });
      first = false;
      return Response.json({ ...artifact, total: 4, courses: [
        csc108Course, engineering,
        { ...csc108Course, id: "utm", code: "CSC108H5", faculty: { code: "ERIN", name: "UTM" } },
        { ...csc108Course, id: "utsc", code: "CSCA08H3", faculty: { code: "SCAR", name: "UTSC" } },
      ] },
        { headers: { ETag: '"combined"' } });
    });
    await useCatalogStore.getState().loadCatalog(["20269"]);
    resetStore();
    await useCatalogStore.getState().loadCatalog(["20269"]);
    expect(preview).not.toHaveBeenCalled();
    expect(useCatalogStore.getState().catalog?.courses).toContainEqual(engineering);
  });

  it.each(["memory", "IndexedDB"])(
    "retries a failed preview on a 304 from %s without losing live Engineering updates",
    async (source) => {
      vi.stubEnv("VITE_PREVIEW_CATALOG", "/extra.json");
      const live = {
        ...csc108Course,
        id: "live",
        code: "AER210H1",
        faculty: { code: "APSC", name: "Engineering" },
        name: "Live title",
      };
      const missing = { ...live, id: "missing", code: "ECE244H1" };
      const preview = vi
        .fn<() => Promise<Response>>()
        .mockRejectedValueOnce(new Error("Preview unavailable"))
        .mockResolvedValueOnce(
          Response.json({
            ...makeArtifact(),
            total: 2,
            courses: [{ ...live, id: "snapshot", name: "Old title" }, missing],
          }),
        );
      const cursor = { updatedAt: "2026-07-10T13:00:00.000Z", id: live.id };
      let firstLoad = true;
      stubFetch(async (input) => {
        const path = String(input);
        if (path === "/extra.json") return preview();
        if (path.startsWith("/api/catalog/updates")) {
          const afterId = new URL(path, "https://example.com").searchParams.get("afterId");
          return Response.json({
            sessions: ["20269"],
            courses: afterId === live.id ? [] : [live],
            nextCursor: cursor,
            hasMore: false,
          });
        }
        if (path.startsWith("/api/course/")) {
          return Response.json({
            course: { ...missing, name: "Refreshed title" },
            updatedAt: "2026-07-10T14:00:00.000Z",
            cached: false,
          });
        }
        if (!firstLoad) return new Response(null, { status: 304 });
        firstLoad = false;
        return Response.json(makeArtifact(), { headers: { ETag: '"run-1"' } });
      });

      const reload = () => {
        if (source === "IndexedDB") resetStore();
        else catalogCache.clear();
        return useCatalogStore.getState().loadCatalog(["20269"]);
      };
      await useCatalogStore.getState().loadCatalog(["20269"]);
      expect(useCatalogStore.getState().error).toContain("campus preview");
      expect(useCatalogStore.getState().catalog?.courses).toEqual([csc108Course]);

      await reload();
      expect(preview).toHaveBeenCalledTimes(2);
      expect(useCatalogStore.getState().error).toBeNull();
      expect(useCatalogStore.getState().catalog?.courses).toEqual([live, csc108Course, missing]);

      await useCatalogStore.getState().refreshCourse(missing);
      await reload();
      expect(preview).toHaveBeenCalledTimes(2);
      expect(useCatalogStore.getState().catalog?.courses[2]?.name).toBe("Refreshed title");
    },
  );

  it("exposes divisionalEnrolmentIndicators from a valid artifact", async () => {
    const indicators: DivisionalEnrolmentIndicators = {
      ARTSC: [{ code: "P", name: "Priority enrolment." }],
    };
    mockCatalogFetch(makeArtifact(indicators));

    await useCatalogStore.getState().loadCatalog(["20269"]);

    const state = useCatalogStore.getState();
    expect(state.status).toBe("ready");
    expect(state.catalog?.divisionalEnrolmentIndicators).toEqual(indicators);
    expect(state.divisionalEnrolmentIndicators).toEqual(indicators);
  });

  it("defaults to an empty map when the artifact omits the field", async () => {
    mockCatalogFetch(makeArtifact());

    await useCatalogStore.getState().loadCatalog(["20269"]);

    const state = useCatalogStore.getState();
    expect(state.status).toBe("ready");
    expect(state.catalog?.divisionalEnrolmentIndicators).toBeUndefined();
    expect(state.divisionalEnrolmentIndicators).toEqual({});
  });

  it("filters malformed indicator entries when parsing the artifact", async () => {
    mockCatalogFetch(
      makeArtifact({
        ARTSC: [
          { code: "P", name: "Priority enrolment." },
          { code: 5, name: "bad" },
          "nope",
        ],
        APSC: "not-an-array",
      }),
    );

    await useCatalogStore.getState().loadCatalog(["20269"]);

    const state = useCatalogStore.getState();
    expect(state.divisionalEnrolmentIndicators).toEqual({
      ARTSC: [{ code: "P", name: "Priority enrolment." }],
    });
  });

  it("ignores unpublished courses cached by a tab running the old client", async () => {
    const artifact = makeArtifact();
    const utm = {
      ...csc108Course,
      id: "utm",
      code: "CSC108H5",
      faculty: { code: "ERIN", name: "UTM" },
    };
    const legacy = {
      key: "20269",
      etag: '"run-1"',
      body: { ...artifact, courses: [csc108Course, utm], total: 2 },
    };
    const requests: Array<string | null> = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/updates")) {
        return Response.json({
          sessions: artifact.sessions,
          courses: [],
          hasMore: false,
          nextCursor: { updatedAt: artifact.scrapedAt, id: "" },
        });
      }
      const etag = new Headers(init?.headers).get("If-None-Match");
      requests.push(etag);
      return etag === legacy.etag
        ? new Response(null, { status: 304 })
        : Response.json(artifact, { headers: { ETag: legacy.etag } });
    });

    // The old tab can write again between page loads, even with the same ETag.
    for (let load = 0; load < 2; load++) {
      resetStore();
      catalogCache.set(legacy.key, legacy);
      await useCatalogStore.getState().loadCatalog(["20269"]);
      expect(useCatalogStore.getState().catalog?.courses).toEqual([csc108Course]);
      expect(catalogCache.get(legacy.key)).toBe(legacy);
    }
    expect(requests).toEqual([null, legacy.etag]);
  });

  it("refreshes known offerings but waits for publication to show new ones after an interrupted scrape", async () => {
    const updated = { ...csc108Course, name: "Updated title" };
    const utm = { ...updated, id: "utm", code: "CSC108H5", faculty: { code: "ERIN", name: "UTM" } };
    const utsc = { ...updated, id: "utsc", code: "CSCA08H3", faculty: { code: "SCAR", name: "UTSC" } };
    const cursor = { updatedAt: "2026-07-10T13:00:00.000Z", id: utm.id };
    const snapshots = [
      Response.json(makeArtifact(), { headers: { ETag: '"original"' } }),
      new Response(null, { status: 304 }),
      Response.json({ ...makeArtifact(), courses: [updated, utm, utsc], total: 3 },
        { headers: { ETag: '"published"' } }),
    ];
    stubFetch(async input => {
      if (!String(input).includes("/api/catalog/updates")) return snapshots.shift()!;
      return Response.json({
        sessions: ["20269"], courses: snapshots.length === 2 ? [updated, utm] : [],
        nextCursor: cursor, hasMore: false,
      });
    });
    for (let load = 0; load < 2; load++) {
      await useCatalogStore.getState().loadCatalog(["20269"]);
      expect(useCatalogStore.getState()).toMatchObject({
        catalog: { courses: [updated], total: 1 }, etag: '"original"', deltaCursor: cursor,
      });
      resetStore();
    }
    await useCatalogStore.getState().loadCatalog(["20269"]);
    expect(useCatalogStore.getState().catalog?.courses.map(course => course.id))
      .toEqual([updated.id, utm.id, utsc.id]);
  });

  it("merges durable D1 deltas after loading the base catalog", async () => {
    const base = structuredClone(csc108Course) as Course;
    base.sections[0]!.currentEnrolment = 10;
    const updated = structuredClone(base) as Course;
    updated.sections[0]!.currentEnrolment = 55;
    const artifact = {
      ...makeArtifact(),
      courses: [base],
    };
    stubFetch(async (input) => {
      if (String(input).includes("/api/catalog/updates")) {
        return Response.json({
          sessions: ["20269"],
          courses: [updated],
          nextCursor: {
            updatedAt: "2026-07-10T13:00:00.000Z",
            id: updated.id,
          },
          hasMore: false,
        });
      }
      return new Response(JSON.stringify(artifact), {
        status: 200,
        headers: { "Content-Type": "application/json", ETag: 'W/"catalog-1"' },
      });
    });

    await useCatalogStore.getState().loadCatalog(["20269"]);

    expect(
      useCatalogStore.getState().catalog?.courses[0]?.sections[0]
        ?.currentEnrolment,
    ).toBe(55);
  });

  it("replaces the complete matching offering during a live refresh", async () => {
    const base = structuredClone(csc108Course) as Course;
    base.code = "PHY132H1";
    base.sectionCode = "S";
    base.id = "winter-id";
    base.sessions = ["20271"];
    base.sections[0]!.name = "PRA0101";
    base.sections[0]!.teachMethod = "PRA";
    base.sections[0]!.currentEnrolment = 30;
    base.sections[0]!.maxEnrolment = 36;

    mockCatalogFetch({
      ...makeArtifact(),
      sessions: ["20271"],
      courses: [base],
    });
    await useCatalogStore.getState().loadCatalog(["20271"]);

    const winter = structuredClone(base) as Course;
    winter.sections[0]!.currentEnrolment = 36;
    winter.sections[0]!.instructors = [{ firstName: "New", lastName: "Lecturer" }];
    winter.sections.push({
      ...structuredClone(winter.sections[0]!),
      name: "PRA0201",
      sectionNumber: "0201",
    });

    stubFetch(async () =>
      Response.json({
        course: winter,
        updatedAt: "2026-07-10T13:00:00.000Z",
        cached: false,
      }),
    );

    const response = await useCatalogStore.getState().refreshCourse(base);

    expect(response).toMatchObject({
      course: { id: winter.id },
      updatedAt: "2026-07-10T13:00:00.000Z",
      cached: false,
    });

    const refreshed = useCatalogStore.getState().catalog?.courses[0];
    expect(refreshed?.sections).toHaveLength(2);
    expect(refreshed?.sections[0]).toMatchObject({
      name: "PRA0101",
      currentEnrolment: 36,
      maxEnrolment: 36,
      instructors: [{ firstName: "New", lastName: "Lecturer" }],
    });

    resetStore();
    stubFetch(async (input) => {
      if (String(input).includes("/api/catalog/updates")) {
        return Response.json({
          sessions: ["20271"],
          courses: [],
          nextCursor: {
            updatedAt: "2026-07-10T13:00:00.000Z",
            id: "winter-id",
          },
          hasMore: false,
        });
      }
      return new Response(null, { status: 304 });
    });
    await useCatalogStore.getState().loadCatalog(["20271"]);
    expect(useCatalogStore.getState().catalog?.courses[0]?.sections).toHaveLength(2);
  });

  it("merges a refresh into the latest store without skipping unseen deltas", async () => {
    const base = structuredClone(csc108Course) as Course;
    mockCatalogFetch(makeArtifact());
    await useCatalogStore.getState().loadCatalog(["20269"]);

    const refreshed = structuredClone(base) as Course;
    refreshed.sections[0]!.currentEnrolment = 88;
    let resolveRefresh!: (response: Response) => void;
    stubFetch(
      () =>
        new Promise<Response>((resolve) => {
          resolveRefresh = resolve;
        }),
    );

    const refresh = useCatalogStore.getState().refreshCourse(base);
    const concurrent = structuredClone(base) as Course;
    concurrent.id = "mat224-id";
    concurrent.code = "MAT224H1";
    const previousCursor = {
      updatedAt: "2026-07-10T12:30:00.000Z",
      id: concurrent.id,
    };
    useCatalogStore.setState((state) => ({
      catalog: state.catalog
        ? { ...state.catalog, courses: [base, concurrent] }
        : null,
      error: "concurrent delta warning",
      deltaCursor: previousCursor,
    }));

    resolveRefresh(
      Response.json({
        course: refreshed,
        updatedAt: "2026-07-10T13:00:00.000Z",
        cached: false,
      }),
    );
    await refresh;

    const state = useCatalogStore.getState();
    expect(state.catalog?.courses.map((course) => course.code)).toEqual([
      "CSC108H1",
      "MAT224H1",
    ]);
    expect(state.catalog?.courses[0]?.sections[0]?.currentEnrolment).toBe(88);
    expect(state.deltaCursor).toEqual(previousCursor);
    expect(state.error).toBe("concurrent delta warning");
    expect(
      (catalogCache.get("v2:20269") as { deltaCursor?: unknown }).deltaCursor,
    ).toEqual(previousCursor);
  });

  it("deduplicates concurrent refreshes for the same session and course", async () => {
    const base = structuredClone(csc108Course) as Course;
    mockCatalogFetch(makeArtifact());
    await useCatalogStore.getState().loadCatalog(["20269"]);

    let resolveRefresh!: (response: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    stubFetch(fetchMock);

    const first = useCatalogStore.getState().refreshCourse(base);
    const second = useCatalogStore.getState().refreshCourse(base);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveRefresh(
      Response.json({
        course: base,
        updatedAt: "2026-07-10T13:00:00.000Z",
        cached: true,
      }),
    );

    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(firstResult).toEqual(secondResult);
    expect(firstResult.cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("surfaces refresh status and Retry-After metadata", async () => {
    const base = structuredClone(csc108Course) as Course;
    mockCatalogFetch(makeArtifact());
    await useCatalogStore.getState().loadCatalog(["20269"]);
    stubFetch(async () =>
      Response.json(
        { error: "rate_limited" },
        { status: 429, headers: { "Retry-After": "45" } },
      ),
    );

    const refresh = useCatalogStore.getState().refreshCourse(base);
    await expect(refresh).rejects.toBeInstanceOf(CourseRefreshRequestError);
    await refresh.catch((error: unknown) => {
      expect(error).toMatchObject({ status: 429, retryAfterSeconds: 45 });
    });
  });

  it("caps Retry-After delays before retrying a claimed refresh", async () => {
    mockCatalogFetch(makeArtifact());
    await useCatalogStore.getState().loadCatalog(["20269"]);
    vi.useFakeTimers();

    const refreshed = structuredClone(csc108Course) as Course;
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json(
          { status: "in_progress", retryAfterSeconds: 2 },
          { status: 202, headers: { "Retry-After": "600" } },
        ),
      )
      .mockResolvedValueOnce(
        Response.json({
          course: refreshed,
          updatedAt: "2026-07-10T13:00:00.000Z",
          cached: false,
        }),
      );
    stubFetch(fetchMock);

    const refresh = useCatalogStore.getState().refreshCourse(refreshed);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await refresh;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

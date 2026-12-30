import { afterEach, expect, it, vi } from "vitest";
import { fetchSupplement } from "../../preview-catalog";
import { CATALOG_DIVISIONS, TTB_PAGE_SIZE } from "./ttb-client";

afterEach(() => vi.unstubAllGlobals());

it.each(["complete", "missing", "duplicate", "missing division", "missing term"])("checks a %s preview before publishing", async status => {
  const courses = Array.from({ length: TTB_PAGE_SIZE + 1 }, (_, id) => ({
    id: status === "duplicate" && id === TTB_PAGE_SIZE ? 0 : id,
    faculty: { code: status === "missing division" ? "ERIN" : CATALOG_DIVISIONS[id % CATALOG_DIVISIONS.length] },
    sectionCode: status === "missing term" ? "F" : ["F", "S", "Y"][id % 3],
  }));
  const page = (items: typeof courses) => Response.json({
    payload: { pageableCourse: { courses: items, total: courses.length } },
  });
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({ sessions: ["20269", "20271", "20269-20271"], courses: [] }))
    .mockResolvedValueOnce(page(courses.slice(0, -1)))
    .mockResolvedValueOnce(status !== "missing" ? page(courses.slice(-1)) :
      Response.json({ payload: null, status: [{ code: 4404 }] }, { status: 404 })));

  if (status !== "complete") await expect(fetchSupplement()).rejects.toThrow("Incomplete campus snapshot");
  else expect(JSON.parse((await fetchSupplement())!).courses).toEqual(courses);
});

import { afterEach, expect, it, vi } from "vitest";
import { fetchSupplement } from "../../preview-catalog";
import { TTB_PAGE_SIZE } from "./ttb-client";

afterEach(() => vi.unstubAllGlobals());

it.each(["complete", "missing"])("checks a %s final preview page before publishing", async status => {
  const courses = Array.from({ length: TTB_PAGE_SIZE + 1 }, (_, id) => ({ id }));
  const page = (items: typeof courses) => Response.json({
    payload: { pageableCourse: { courses: items, total: courses.length } },
  });
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({ sessions: ["20269"], courses: [] }))
    .mockResolvedValueOnce(page(courses.slice(0, -1)))
    .mockResolvedValueOnce(status === "complete" ? page(courses.slice(-1)) :
      Response.json({ payload: null, status: [{ code: 4404 }] }, { status: 404 })));

  if (status === "missing") await expect(fetchSupplement()).rejects.toThrow("Incomplete campus snapshot");
  else expect(JSON.parse((await fetchSupplement())!).courses).toEqual(courses);
});

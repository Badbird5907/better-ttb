import { gzipSync } from "node:zlib";
import type { Plugin } from "vite";
import type { Course } from "@better-ttb/shared";
import { CATALOG_DIVISIONS, TTB_PAGE_SIZE, annualCatalogTerms, buildPageableCoursesBody, getPageableCourses } from "./src/server/ttb-client";

// Previews have no scheduled scraper. During rollout, supplement the live
// catalog once at build time instead of scraping on each visitor's request.
export function previewCatalog(): Plugin {
  return {
    name: "preview-catalog",
    applyToEnvironment: (environment) => environment.name === "client",
    async buildStart() {
      try {
        const source = await fetchSupplement();
        if (source) this.emitFile({ type: "asset", fileName: "campus-preview.json.gz", source: gzipSync(source) });
      } catch (error) {
        this.warn(`Using the live catalog only. campus preview unavailable. ${error}`);
      }
    },
  };
}

export async function fetchSupplement() {
  const response = await fetch("https://ttb.evanyu.dev/api/catalog", {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Catalog returned HTTP ${response.status}`);
  const { courses, sessions } = await response.json() as { courses: Course[]; sessions: string[] };
  const live = new Set(courses.map((course) => course.faculty.code));
  const divisions = CATALOG_DIVISIONS.filter((code) => !live.has(code));
  if (!divisions.length) return null;

  const supplement: Course[] = [];
  for (let page = 1; ; page++) {
    const { pageableCourse } = await getPageableCourses(
      buildPageableCoursesBody({ sessions, divisions, page }),
      { signal: AbortSignal.timeout(20_000) },
    );
    // A missing page can report zero total, even after a successful first page.
    const expected = Math.min(TTB_PAGE_SIZE, pageableCourse.total - supplement.length);
    if (expected <= 0 || pageableCourse.courses.length !== expected) throw new Error("Incomplete campus snapshot");
    supplement.push(...pageableCourse.courses);
    if (supplement.length === pageableCourse.total) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const terms = annualCatalogTerms(sessions);
  const missing = divisions.some(code => {
    const received = new Set(supplement.filter(c => c.faculty.code === code).map(c => c.sectionCode));
    return !received.size || terms.some(term => !received.has(term));
  });
  if (missing || new Set(supplement.map(course => course.id)).size !== supplement.length) {
    throw new Error("Incomplete campus snapshot");
  }
  return JSON.stringify({
    sessions,
    scrapedAt: new Date().toISOString(),
    courses: supplement,
    total: supplement.length,
  });
}

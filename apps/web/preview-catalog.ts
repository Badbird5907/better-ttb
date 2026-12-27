import type { Plugin } from "vite";
import type { Course } from "@better-ttb/shared";
import { buildPageableCoursesBody, getPageableCourses } from "./src/server/ttb-client";

// Previews have no scheduled scraper. During rollout, supplement the live
// catalog once at build time instead of scraping on each visitor's request.
export function previewCatalog(): Plugin {
  return {
    name: "preview-catalog",
    applyToEnvironment: (environment) => environment.name === "client",
    async buildStart() {
      try {
        const source = await fetchSupplement();
        if (source) this.emitFile({ type: "asset", fileName: "engineering-preview.json", source });
      } catch (error) {
        this.warn(`Using the live catalog only. Engineering preview unavailable. ${error}`);
      }
    },
  };
}

async function fetchSupplement() {
  const response = await fetch("https://ttb.evanyu.dev/api/catalog", {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Catalog returned HTTP ${response.status}`);
  const { courses, sessions } = await response.json() as { courses: Course[]; sessions: string[] };
  if (courses.some((course) => course.faculty.code === "APSC")) return null;

  const engineering: Course[] = [];
  for (let page = 1; ; page++) {
    const { pageableCourse } = await getPageableCourses(
      buildPageableCoursesBody({ sessions, divisions: ["APSC"], page }),
      { signal: AbortSignal.timeout(20_000) },
    );
    engineering.push(...pageableCourse.courses);
    if (engineering.length >= pageableCourse.total || !pageableCourse.courses.length) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (!engineering.length) throw new Error("Empty Engineering preview catalog");
  return JSON.stringify({
    sessions,
    scrapedAt: new Date().toISOString(),
    courses: engineering,
    total: engineering.length,
  });
}

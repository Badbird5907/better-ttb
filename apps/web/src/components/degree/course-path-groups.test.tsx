import type { Course } from "@better-ttb/shared";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: React.ReactNode }) => <a href="/">{children}</a>,
}));

import { TooltipProvider } from "@/components/ui/tooltip";
import { CoursePathView } from "./course-path-view";

interface Texts {
  prereq?: string;
  coreq?: string;
}

const course = (code: string, { prereq, coreq }: Texts = {}) =>
  ({
    code,
    sectionCode: "F",
    name: "Course",
    cmCourseInfo: { prerequisitesText: prereq ?? null, corequisitesText: coreq ?? null },
  }) as unknown as Course;

function readView(code: string, texts: Texts, later: Record<string, string> = {}) {
  const courses = [course(code, texts), ...Object.entries(later).map(([other, prereq]) => course(other, { prereq }))];
  return renderToStaticMarkup(
    <TooltipProvider>
      <CoursePathView code={code} courses={courses} />
    </TooltipProvider>,
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
}

describe("corequisites in the course path", () => {
  it("shows the choices of STA130H1 instead of twelve courses to take together", () => {
    const text = readView("STA130H1", {
      coreq:
        "MAT130H1/ MAT135H1/ MAT136H1/ (MAT148H1, MAT149H1)/ MAT137Y1/ (MAT158H1, MAT159H1)/ MAT157Y1, (CSC108H1/ equivalent programming experience)/ CSC110Y1/ CSC148H1 *Note: the corequisite may be completed either concurrently or in advance.",
    });
    expect(text).toContain(
      "Complete beforehand or take together One of MAT130H1 MAT135H1 MAT136H1 All of MAT148H1 MAT149H1 MAT137Y1 All of MAT158H1 MAT159H1 MAT157Y1 One of CSC108H1 equivalent programming experience unverified CSC110Y1 CSC148H1",
    );
    expect(text).toContain("the corequisite may be completed either concurrently or in advance");
  });

  it("lists corequisites that are all needed without a choice", () => {
    const text = readView("DRM403Y1", { coreq: "DRM400H1, DRM413H1" });
    expect(text).toContain("Complete beforehand or take together DRM400H1 DRM413H1");
    expect(text).not.toContain("One of");
  });

  it.each([
    ["CHM327H1", "Recommended: CHM326H1 or CHM328H1"],
    ["CHM110H5", "Recommended Corequisite: (MAT132H5 and MAT134H5) or (MAT135H5 and MAT136H5) or MAT137Y5"],
    ["MGT420H5", "Highly Recommended: MGT421H5 and MGT422H5 and (MGT326H5 or MGT426H5) and MGT429H5"],
  ])("does not ask to take the recommended corequisites of %s", (code, coreq) => {
    const text = readView(code, { coreq });
    expect(text).toContain(coreq);
    expect(text).not.toContain("Complete beforehand or take together");
  });

  it("names MAT157H5's corequisite beside the term it is recommended in", () => {
    const text = readView("MAT157H5", {
      coreq: "MAT102H5 (strongly recommended in the Fall term for students taking MAT157H5 in their first year).",
    });
    expect(text).toContain("Complete beforehand or take together MAT102H5");
    expect(text).toContain("strongly recommended in the Fall term");
  });

  it("shows PHL233H1's choice of subjects as one amount", () => {
    const coreq = "1.0 credit in Mathematics, Physics, Chemistry, Engineering, or Computer Science";
    const text = readView("PHL233H1", { coreq });
    expect(text).toContain(`Complete beforehand or take together ${coreq}`);
    expect(text).not.toContain("One of");
  });
});

describe("the header of the course path", () => {
  it("asks for a review when CLA310H5's prerequisite depends on the student's program", () => {
    const text = readView("CLA310H5", {
      prereq:
        "Prerequisite for CLA students: (CLA231H5 or CLA233H5) and for RLG students: any pertinent RLG course at the 200+ level.",
    });
    expect(text).not.toContain("Prerequisites None listed");
    expect(text).toContain("Prerequisites Needs review");
    expect(text).toContain("CLA231H5");
    expect(readView("CSC108H1", {})).toContain("Prerequisites None listed");
  });
});

describe("courses unlocked in the course path", () => {
  it("groups UTSC courses by the level their letter gives", () => {
    const text = readView("CSCA48H3", {}, {
      CSCB09H3: "CSCA48H3 and [CGPA of at least 3.5, or enrolment in a CSC Subject POSt]",
      CSCB58H3: "[CSCA48H3 or PHYB57H3/(PSCB57H3)] and [CGPA of at least 3.5, or enrolment in a CSC Subject POSt]",
      CSCD60H3: "CSCA48H3, CSCB09H3, CSCB58H3, CSCC37H3, [MATA22H3 or MATA23H3], MATB24H3",
      CSC207H1: "60% or higher in CSC148H1/ 60% or higher in CSCA48H3",
    });
    expect(text).toMatch(/200-level CSC207H1.*CSCB09H3.*CSCB58H3.*400-level CSCD60H3/);
    expect(text).not.toMatch(/000-level|500-level|600-level/);
  });
});

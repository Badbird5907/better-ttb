import type { Course } from "@better-ttb/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";
import type { Faculty } from "@/stores/term";
import { CourseDetailBody } from "./course-detail-sheet";

const student = vi.hoisted((): { faculty: Faculty } => ({ faculty: "ARTSC" }));
vi.mock("@/stores/term", async (original) => ({
  ...(await original<typeof import("@/stores/term")>()),
  useTermStore: (select: (state: { faculty: Faculty }) => unknown) => select(student),
}));
afterEach(() => { student.faculty = "ARTSC"; });

const info = csc108Course.cmCourseInfo!;
const tag = (org: string, code: string) => ({ org: { code: org }, breadthTypes: [{ code }] });

function details(code: string, faculty: string, overrides: Partial<Course>) {
  return renderToStaticMarkup(
    <TooltipProvider>
      <CourseDetailBody
        course={{ ...csc108Course, code, faculty: { code: faculty, name: "" }, sections: [], ...overrides }}
        chosen={{}}
        planSelectedSections={[]}
        onChoose={() => {}}
        onClearChoice={() => {}}
      />
    </TooltipProvider>,
  );
}

describe("breadth on another campus's course", () => {
  const csc108h5 = {
    breadths: [tag("ERIN", "Sci"), tag("ARTSC", "BR=5")],
    cmCourseInfo: { ...info, breadthRequirements: [], distributionRequirements: ["Science"] },
  };
  const csc108h1 = { breadths: [tag("ERIN", "Sci"), tag("ARTSC", "BR=5")] };

  it("adds the Arts & Science category for an Arts & Science student (CSC108H5)", () => {
    const html = details("CSC108H5", "ERIN", csc108h5);
    expect(html).toContain("UTM distribution");
    expect(html).toContain(">Science<");
    expect(html).toContain("Arts &amp; Science breadth");
    expect(html).toContain("BR 5");
  });

  it("adds UTM's category for a UTM student (CSC108H1), and leaves an Arts & Science student's view alone", () => {
    expect(details("CSC108H1", "ARTSC", csc108h1)).not.toContain("UTM distribution");
    student.faculty = "ERIN";
    const html = details("CSC108H1", "ARTSC", csc108h1);
    expect(html).toContain("Arts &amp; Science breadth");
    expect(html).toContain("UTM distribution");
  });

  it("shows only the course's own campus to its students and when the other has no category", () => {
    student.faculty = "ERIN";
    expect(details("CSC108H5", "ERIN", csc108h5)).not.toContain("Arts &amp; Science breadth");
    student.faculty = "SCAR";
    const html = details("CSC108H5", "ERIN", csc108h5);
    expect(html).not.toContain("UTSC breadth");
    expect(html).not.toContain("No category listed");
  });

  it("shows the calendar's category, not a different timetable tag (PSYC16H3)", () => {
    const html = details("PSYC16H3", "SCAR", {
      breadths: [tag("SCAR", "NatSci")],
      cmCourseInfo: { ...info, breadthRequirements: ["Social & Behavioural Sciences"], distributionRequirements: [] },
    });
    expect(html).toContain("Social &amp; Behavioural Sciences");
    expect(html).not.toContain("Natural Sciences");
  });
});

describe("calendar notes", () => {
  it("shows the calendar's note about who may take a course (HLTA20H3)", () => {
    const html = details("HLTA20H3", "SCAR", {
      notes: [],
      cmCourseInfo: {
        ...info,
        prerequisitesText: "<p>Grade 12 Biology</p>",
        note: "<p>Students that have not taken Grade 12 Biology must enroll and successfully pass BIOA11H3 before enrolling in HLTA20H3.</p>",
      },
    });
    expect(html).toContain("Calendar note");
    expect(html).toContain("must enroll and successfully pass BIOA11H3");
  });

  it.each([null, "", "<p> </p>"])("omits the block when there is no note (%j)", (note) => {
    expect(details("CSC108H5", "ERIN", { cmCourseInfo: { ...info, note } })).not.toContain("Calendar note");
  });
});

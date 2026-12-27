import { FALL_2026, type Course } from "@better-ttb/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { demoCatalog } from "@/lib/demo/catalog";
import { CourseDetailBody } from "./course-detail-sheet";

const course = demoCatalog([FALL_2026]).courses[0]!;
const elective = {
  org: { code: "APSC" },
  breadthTypes: [
    { kind: "ELECTIVE", code: "CS" },
    { kind: "ELECTIVE", code: "HSS" },
  ],
};

function details(overrides: Partial<Course>) {
  return renderToStaticMarkup(
    <CourseDetailBody
      course={{ ...course, sections: [], cmCourseInfo: null, ...overrides }}
      chosen={{}}
      planSelectedSections={[]}
      onChoose={() => {}}
      onClearChoice={() => {}}
    />,
  );
}

describe("course details", () => {
  it("shows Engineering electives alongside Arts & Science breadth and history", () => {
    const html = details({ breadths: [...course.breadths, elective] });
    expect(html).toContain("BR 5");
    expect(html).toContain("Complementary Studies (CS)");
    expect(html).toContain("Humanities &amp; Social Sciences (HSS)");
    expect(html).toContain("Enrolment history");
    expect(html).not.toContain("assigned sections");
  });

  it("shows ACORN guidance and electives without Arts & Science estimates for APSC", () => {
    const html = details({
      faculty: { code: "APSC", name: "Faculty of Applied Science and Engineering" },
      breadths: [elective],
    });
    expect(html).toContain("Complementary Studies (CS)");
    expect(html).toContain("assigned sections");
    expect(html).toContain("ACORN");
    expect(html).not.toContain("No breadth listed");
    expect(html).not.toContain("Enrolment history");
  });

  it("omits the elective section when there are no Engineering labels", () => {
    expect(details({})).not.toContain("Engineering electives");
  });
});

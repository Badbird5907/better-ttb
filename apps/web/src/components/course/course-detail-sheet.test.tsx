import { FALL_2026, type Course } from "@better-ttb/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { demoCatalog } from "@/lib/demo/catalog";
import { buildRequisiteGraph } from "@/lib/requisites/graph";
import { CourseDetailBody } from "./course-detail-sheet";
import { ExclusionsView } from "./exclusions-view";
import { checkCourse } from "./rule-view";
import { RequisiteView } from "./requisite-view";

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
    <TooltipProvider>
      <CourseDetailBody
        course={{ ...course, sections: [], cmCourseInfo: null, ...overrides }}
        chosen={{}}
        planSelectedSections={[]}
        onChoose={() => {}}
        onClearChoice={() => {}}
      />
    </TooltipProvider>,
  );
}

describe("course details", () => {
  const section = course.sections[0]!;
  const slot = section.meetingTimes[0]!;

  it.each(["Y", "N"])("keeps untimed in-person sections separate from async (TBA %s)", (tbaInd) => {
    const html = details({ sections: [{ ...section, tbaInd, meetingTimes: [] }] });
    expect(html).toContain("Fall · TBA");
    expect(html).toContain("In person");
    expect(html).not.toContain("Async");
  });

  it("shows asynchronous delivery only in the declared term alongside timed winter meetings", () => {
    const html = details({
      sectionCode: "Y",
      sections: [{
        ...section,
        tbaInd: "Y",
        deliveryModes: [{ session: "20269", mode: "ASYNC" }, { session: "20271", mode: "INPER" }],
        meetingTimes: [{ ...slot, sessionCode: "20271" }],
      }],
    });
    expect(html).toContain("Fall · Asynchronous");
    expect(html).toContain("Winter · Mon 10:00-12:00 · Weekly");
    expect(html).toContain(">Async<");
  });

  it("distinguishes same-time practicals and explains manual export limits", () => {
    const html = details({
      sections: (["SECOND_AND_FOURTH_WEEK", "FIRST_AND_THIRD_WEEK", "MANUAL"] as const)
        .map((repetitionTime, i) => ({
          ...section,
          teachMethod: "PRA",
          name: `PRA010${i + 1}`,
          meetingTimes: [{ ...slot, repetitionTime }],
        })),
    });
    expect(html).toContain("Biweekly (weeks 2 &amp; 4)");
    expect(html).toContain("Biweekly (weeks 1 &amp; 3)");
    expect(html).toContain("Manual dates");
    expect(html).toContain("Omitted from calendar export");
  });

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

  it("shows one prerequisites card and skips empty requirement cards", () => {
    const html = details({ cmCourseInfo: { ...course.cmCourseInfo!, prerequisitesText: "", corequisitesText: "", exclusionsText: "" } });
    expect(details({})).toContain("Unavailable");
    expect(html.match(/Prerequisite/g)).toHaveLength(1);
    expect(html).toContain("None listed");
    expect(html).not.toContain("Corequisites");
    expect(html).not.toContain("Exclusions");
  });

  it("folds unavailable alternatives but always lists exclusions", () => {
    const html = `${course.code}/ XXX100H5`;
    const graph = buildRequisiteGraph([course]);
    const focus = {
      ...course,
      code: "AAA100H1",
      cmCourseInfo: { ...course.cmCourseInfo!, prerequisitesText: html },
    };
    const check = checkCourse(focus, graph, {
      completed: {}, historyComplete: true, planned: [], permissions: new Set(),
    });
    const rules = renderToStaticMarkup(
      <TooltipProvider>
        <RequisiteView title="Prerequisites" html={html} kind="prereq" check={check} />
      </TooltipProvider>,
    );
    const exclusions = renderToStaticMarkup(
      <TooltipProvider>
        <ExclusionsView html={html} graph={graph} courseCode={focus.code} />
      </TooltipProvider>,
    );
    expect(rules).not.toContain("XXX100H5");
    expect(rules).toContain("+1 not in catalog");
    expect(exclusions).toContain("XXX100H5");
  });

  it("names known enrolment codes when their description is missing", () => {
    const html = details({ sections: [{ ...section, enrolmentInd: "E", enrolmentControls: [] }] });
    expect(html).toContain("Enrol through the department");
  });
});

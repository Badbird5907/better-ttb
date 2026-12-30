import type {
  Course,
  LinkedMeetingSection,
  MeetingTime,
  Section,
  SectionCode,
  TeachMethod,
} from "@better-ttb/shared";
import { describe, expect, it } from "vitest";
import { generate } from "@better-ttb/generator";

import type { PinnedCourse, Plan } from "@/stores/plan";

import {
  applyCandidateSelections,
  buildGeneratorCourseInputs,
  buildTermBlocks,
  detectLinkageViolationSectionKeys,
  findPlanSelectionIssues,
  fixedSectionsForTerm,
  optionalActivities,
  planForTerm,
  sectionConflictsWithPlan,
  selectedSectionKey,
  type PlanSelectedSection,
  type SelectedTimetableSection,
} from "./timetable";

describe("findPlanSelectionIssues", () => {
  it("reports removed sections without changing the saved plan", () => {
    const plan: Plan = {
      id: "plan",
      name: "Plan",
      sessions: ["20271"],
      prefs: {},
      pinned: [
        {
          courseCode: "PHY132H1",
          sectionCode: "S",
          chosen: { PRA: "PRA0101" },
        },
      ],
    };
    const course = {
      id: "winter-id",
      code: "PHY132H1",
      sectionCode: "S",
      sections: [section("PRA", "PRA0201")],
    } as unknown as Course;

    expect(
      findPlanSelectionIssues(plan, new Map([["PHY132H1:S", course]])),
    ).toEqual([
      {
        kind: "missing-section",
        courseCode: "PHY132H1",
        sectionCode: "S",
        teachMethod: "PRA",
        sectionName: "PRA0101",
      },
    ]);
    expect(plan.pinned[0]?.chosen.PRA).toBe("PRA0101");
  });
});

describe("sectionConflictsWithPlan", () => {
  it("does not flag an F section against an S section at the same time", () => {
    // Fall-only and Winter-only courses never share a term, so an identical
    // time slot is not a real conflict.
    const candidate = section("LEC", "LEC0101", meeting(1, "10:00", "11:00", "20269"));
    const selected: PlanSelectedSection[] = [
      planSection("MAT100H1", "S", "LEC", "LEC0101", meeting(1, "10:00", "11:00", "20271")),
    ];

    expect(
      sectionConflictsWithPlan(candidate, "F", "CSC100H1:F", selected),
    ).toBeNull();
  });

  it("flags a Y section overlapping an F section in the fall term", () => {
    // The Y course meets in the fall (session 20269) and collides with the
    // fall-only course, so the overlap surfaces in the fall term comparison.
    const candidate = section("LEC", "LEC0101", meeting(2, "13:00", "14:00", "20269"));
    const fallSelection = planSection(
      "PHY100H1",
      "F",
      "LEC",
      "LEC0101",
      meeting(2, "13:00", "14:00", "20269"),
    );
    const selected: PlanSelectedSection[] = [fallSelection];

    const conflict = sectionConflictsWithPlan(candidate, "Y", "MAT137Y1:Y", selected);

    expect(conflict).toBe(fallSelection);
  });

  it("skips sections belonging to the same course", () => {
    // Two teaching methods of the same pinned course are never compared to
    // each other, even when their times overlap.
    const candidate = section("TUT", "TUT0101", meeting(3, "09:00", "10:00", "20269"));
    const selected: PlanSelectedSection[] = [
      planSection("CSC108H1", "F", "LEC", "LEC0101", meeting(3, "09:00", "10:00", "20269")),
    ];

    expect(
      sectionConflictsWithPlan(candidate, "F", "CSC108H1:F", selected),
    ).toBeNull();
  });
});

describe("detectLinkageViolationSectionKeys", () => {
  it("flags nothing for a valid CSC207 lecture + tutorial pair", () => {
    // TUT0201 links back to LEC0101 (the selected lecture) → the pair is valid.
    const selected: PlanSelectedSection[] = [
      linkedPlanSection("CSC207H1", "F", "LEC", "LEC0101"),
      linkedPlanSection("CSC207H1", "F", "TUT", "TUT0201", [linkedRef("LEC", "0101")]),
    ];

    expect(detectLinkageViolationSectionKeys(selected)).toEqual(new Set());
  });

  it("flags a tutorial linked to a different lecture than the one selected", () => {
    // TUT0301 links to LEC0201, but LEC0101 is selected. The tutorial's outgoing
    // link doesn't match, and the lecture (null links) is still permitted, so
    // only the tutorial key is flagged.
    const selected: PlanSelectedSection[] = [
      linkedPlanSection("CSC207H1", "F", "LEC", "LEC0101"),
      linkedPlanSection("CSC207H1", "F", "TUT", "TUT0301", [linkedRef("LEC", "0201")]),
    ];

    expect(detectLinkageViolationSectionKeys(selected)).toEqual(
      new Set([selectedSectionKey({ courseCode: "CSC207H1", sectionCode: "F" }, "TUT", "TUT0301")]),
    );
  });

  it("also flags a lecture that declares an empty outgoing link array", () => {
    // With linkedMeetingSections === [], the lecture is only permitted if the
    // selected tutorial links to it. Here TUT0301 links to LEC0201, so both the
    // lecture and the tutorial are flagged.
    const selected: PlanSelectedSection[] = [
      linkedPlanSection("CSC207H1", "F", "LEC", "LEC0101", []),
      linkedPlanSection("CSC207H1", "F", "TUT", "TUT0301", [linkedRef("LEC", "0201")]),
    ];

    expect(detectLinkageViolationSectionKeys(selected)).toEqual(
      new Set([
        selectedSectionKey({ courseCode: "CSC207H1", sectionCode: "F" }, "LEC", "LEC0101"),
        selectedSectionKey({ courseCode: "CSC207H1", sectionCode: "F" }, "TUT", "TUT0301"),
      ]),
    );
  });

  it("does not compare sections across different courses", () => {
    // A tutorial with an unmatched link is nonetheless permitted here: it has no
    // OTHER selected section within its own course to violate linkage against
    // (the MAT lecture belongs to a different course and is never compared).
    const selected: PlanSelectedSection[] = [
      linkedPlanSection("CSC207H1", "F", "TUT", "TUT0301", [linkedRef("LEC", "0201")]),
      linkedPlanSection("MAT137Y1", "Y", "LEC", "LEC0101"),
    ];

    expect(detectLinkageViolationSectionKeys(selected)).toEqual(new Set());
  });
});

describe("buildTermBlocks", () => {
  it("preserves a TBA section's known winter time and its conflicts", () => {
    const trn = timetableSection("TRN299Y1", "Y", "LEC", "LEC0101", [
      meeting(5, "15:00", "17:00", "20271"),
    ]);
    trn.section.tbaInd = "Y";
    const other = timetableSection("MAT100H1", "S", "LEC", "LEC0101", [
      meeting(5, "16:00", "17:00", "20271"),
    ]);
    expect(buildTermBlocks([trn], "fall")).toMatchObject({
      blocks: [], unscheduled: [{ reason: "TBA" }],
    });
    expect(buildTermBlocks([trn, other], "winter")).toMatchObject({
      blocks: [
        { day: 5, startMillis: 15 * 3_600_000, endMillis: 17 * 3_600_000, conflict: true },
        { conflict: true },
      ],
      unscheduled: [],
    });
  });

  it("only calls an unscheduled section asynchronous in the declared term", () => {
    const selected = timetableSection("ACT391H1", "Y", "LEC", "LEC0101", []);
    selected.section.deliveryModes.push({ session: "20271", mode: "ASYNC" });
    expect(buildTermBlocks([selected], "fall").unscheduled[0]?.reason).toBe("TBA");
    expect(buildTermBlocks([selected], "winter").unscheduled[0]?.reason).toBe("Asynchronous");
    selected.section.deliveryModes = [];
    expect(buildTermBlocks([selected], "winter").unscheduled[0]?.reason).toBe("TBA");
  });

  it("shows alternating weeks and manual dates on grid blocks", () => {
    const selected = timetableSection("AER372H1", "S", "PRA", "PRA0101", [
      meeting(1, "09:00", "12:00", "20271"),
    ]);
    const slot = selected.section.meetingTimes[0]!;
    slot.repetitionTime = "SECOND_AND_FOURTH_WEEK";
    expect(buildTermBlocks([selected], "winter").blocks[0]?.room).toContain("Weeks 2 & 4");
    slot.repetitionTime = "MANUAL";
    expect(buildTermBlocks([selected], "winter").blocks[0]?.room).toContain("Manual dates");
  });

  it("marks blocks whose section key is in the disallowed set", () => {
    const lecture = timetableSection("CSC207H1", "F", "LEC", "LEC0101", [
      meeting(1, "10:00", "11:00", "20269"),
    ]);
    const tutorial = timetableSection("CSC207H1", "F", "TUT", "TUT0301", [
      meeting(2, "13:00", "14:00", "20269"),
    ]);
    const disallowedSectionKeys = new Set([tutorial.key]);

    const { blocks } = buildTermBlocks([lecture, tutorial], "fall", { disallowedSectionKeys });

    const lectureBlock = blocks.find((block) => block.sectionKey === lecture.key);
    const tutorialBlock = blocks.find((block) => block.sectionKey === tutorial.key);

    expect(lectureBlock?.disallowed).toBe(false);
    expect(tutorialBlock?.disallowed).toBe(true);
  });

  it("defaults disallowed to false when no set is provided", () => {
    const lecture = timetableSection("CSC207H1", "F", "LEC", "LEC0101", [
      meeting(1, "10:00", "11:00", "20269"),
    ]);

    const { blocks } = buildTermBlocks([lecture], "fall");

    expect(blocks.every((block) => block.disallowed === false)).toBe(true);
  });
});

describe("buildGeneratorCourseInputs", () => {
  const fall = "20269";
  const winter = "20271";

  function offering(code: string, sectionCode: SectionCode, sections: Section[]): Course {
    return { id: `${code}${sectionCode}`, code, sectionCode, name: code, sections } as unknown as Course;
  }

  function setUp(yearChoice: string | null) {
    const courses = [
      offering("CSC108H1", "F", [
        section("LEC", "LEC0101", meeting(1, "10:00", "11:00", fall)),
      ]),
      offering("CSC108H1", "S", [
        section("LEC", "LEC0101", meeting(2, "10:00", "11:00", winter)),
      ]),
      offering("MAT137Y1", "Y", [
        section(
          "LEC",
          "LEC0101",
          meeting(1, "10:00", "11:00", fall),
          meeting(1, "10:00", "11:00", winter),
        ),
        section(
          "LEC",
          "LEC0201",
          meeting(3, "10:00", "11:00", fall),
          meeting(3, "10:00", "11:00", winter),
        ),
      ]),
    ];
    const plan: Plan = {
      id: "plan",
      name: "Plan",
      sessions: [fall, winter],
      prefs: {},
      pinned: [
        { courseCode: "CSC108H1", sectionCode: "F", chosen: { LEC: "LEC0101" } },
        { courseCode: "CSC108H1", sectionCode: "S", chosen: {} },
        { courseCode: "MAT137Y1", sectionCode: "Y", chosen: { LEC: yearChoice } },
      ],
    };

    return {
      plan,
      coursesByKey: new Map(
        courses.map((course) => [`${course.code}:${course.sectionCode}`, course]),
      ),
    };
  }

  it("only includes courses that run in the term", () => {
    const { plan, coursesByKey } = setUp(null);

    expect(planForTerm(plan, "winter").pinned.map((pinned) => pinned.sectionCode)).toEqual([
      "S",
      "Y",
    ]);
    expect(
      buildGeneratorCourseInputs(plan, coursesByKey, "winter").map(
        (input) => input.course.sectionCode,
      ),
    ).toEqual(["S", "Y"]);
  });

  it("applies the exact offering even when section names repeat in both terms", () => {
    const { plan, coursesByKey } = setUp(null);
    const winter = coursesByKey.get("CSC108H1:S")!;
    const result = generate([{ course: winter }], { rules: [], term: "winter" });
    expect(applyCandidateSelections(plan, coursesByKey, result.candidates[0]!)).toEqual([
      { courseCode: "CSC108H1", sectionCode: "S", teachMethod: "LEC", sectionName: "LEC0101" },
    ]);
  });

  it("only omits explicitly optional activities, never locks, linked or required sections", () => {
    const { plan, coursesByKey } = setUp(null);
    const course = coursesByKey.get("CSC108H1:S")!;
    const pin = plan.pinned[1]!;
    const tutorial = section("TUT", "TUT0101");
    course.primaryTeachMethod = "LEC";
    course.sections.push(tutorial, section("PRA", "PRA0101"));
    const skip = new Set(["CSC108H1:S:TUT", "CSC108H1:S:PRA", "CSC108H1:S:LEC"]);
    const methods = () => buildGeneratorCourseInputs(plan, coursesByKey, "winter", skip)[0]!
      .course.sections.map(s => s.teachMethod);
    expect(methods()).toEqual(["LEC", "TUT", "PRA"]);
    course.notes = [{ name: "Course Note", type: "COURSE", content: "Optional weekly tutorials are offered." }];
    expect(methods()).toEqual(["LEC", "PRA"]);
    expect(course.sections).toHaveLength(3);
    pin.chosen.TUT = tutorial.name;
    expect(methods()).toEqual(["LEC", "TUT", "PRA"]);
    pin.chosen.TUT = null;
    course.sections[0]!.linkedMeetingSections = [linkedRef("TUT", "0101")];
    expect(optionalActivities(course, pin)).toEqual([]);
    course.sections[0]!.linkedMeetingSections = null;
    tutorial.requiredPractical = "PRA0101";
    expect(optionalActivities(course, pin)).toEqual([]);
    delete tutorial.requiredPractical;
    course.notes[0]!.content = "Optional synchronous components. Tutorials are optional only for repeat students.";
    expect(optionalActivities(course, pin)).toEqual([]);
  });

  function generateWinter(yearChoice: string | null, allowConflicts = false) {
    const { plan, coursesByKey } = setUp(yearChoice);
    return generate(buildGeneratorCourseInputs(plan, coursesByKey, "winter"), {
      rules: [], term: "winter", allowConflicts,
      fixedSections: fixedSectionsForTerm(plan, coursesByKey, "winter"),
    });
  }

  it("keeps full-year choices clear of the other term, including locked sections", () => {
    const result = generateWinter(null);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]!.selections.map(s => s.sectionName)).toEqual(["LEC0101", "LEC0201"]);
    expect(generateWinter("LEC0101").candidates).toHaveLength(0);
    const fallback = generateWinter("LEC0101", true).candidates[0]!;
    expect(fallback.conflicts?.[0]).toMatchObject({ term: "fall" });
    expect(fallback.selections.map(s => s.sectionCode)).toEqual(["S", "Y"]);
  });

  it("keeps full-year sections that only meet on the other weeks", () => {
    const { plan, coursesByKey } = setUp(null);
    const repeat = (key: string, repetitionTime: MeetingTime["repetitionTime"]) => {
      for (const meetingTime of coursesByKey.get(key)!.sections[0]!.meetingTimes) {
        meetingTime.repetitionTime = repetitionTime;
      }
    };
    repeat("CSC108H1:F", "FIRST_AND_THIRD_WEEK");
    repeat("MAT137Y1:Y", "SECOND_AND_FOURTH_WEEK");

    const result = generate(buildGeneratorCourseInputs(plan, coursesByKey, "winter"), {
      rules: [], term: "winter", fixedSections: fixedSectionsForTerm(plan, coursesByKey, "winter"),
    });
    expect(result.candidates).toHaveLength(2);
  });

  it("never excludes a full-year section the user picked", () => {
    const { plan, coursesByKey } = setUp("LEC0101");
    const [, year] = buildGeneratorCourseInputs(plan, coursesByKey, "winter");

    expect(year?.locked).toEqual({ LEC: "LEC0101" });
    expect(year?.excludedSections).toBeUndefined();
  });
});

function linkedPlanSection(
  courseCode: string,
  sectionCode: SectionCode,
  teachMethod: TeachMethod,
  sectionName: string,
  linkedMeetingSections: LinkedMeetingSection[] | null = null,
): PlanSelectedSection {
  return {
    courseKey: `${courseCode}:${sectionCode}`,
    courseCode,
    sectionCode,
    teachMethod,
    section: {
      ...section(teachMethod, sectionName),
      linkedMeetingSections,
    },
  };
}

function timetableSection(
  courseCode: string,
  sectionCode: SectionCode,
  teachMethod: TeachMethod,
  sectionName: string,
  meetings: MeetingTime[],
): SelectedTimetableSection {
  const pinned: PinnedCourse = { courseCode, sectionCode, chosen: {} };
  const sec = section(teachMethod, sectionName, ...meetings);
  const course = {
    id: courseCode,
    code: courseCode,
    sectionCode,
    name: courseCode,
    sections: [sec],
  } as unknown as Course;

  return {
    key: selectedSectionKey(pinned, teachMethod, sectionName),
    courseKey: `${courseCode}:${sectionCode}`,
    course,
    pinned,
    teachMethod,
    section: sec,
  };
}

function linkedRef(teachMethod: string, sectionNumber: string): LinkedMeetingSection {
  return { teachMethod, sectionNumber, type: null };
}

function planSection(
  courseCode: string,
  sectionCode: SectionCode,
  teachMethod: TeachMethod,
  sectionName: string,
  ...meetings: MeetingTime[]
): PlanSelectedSection {
  return {
    courseKey: `${courseCode}:${sectionCode}`,
    courseCode,
    sectionCode,
    teachMethod,
    section: section(teachMethod, sectionName, ...meetings),
  };
}

function section(
  teachMethod: TeachMethod,
  sectionName: string,
  ...meetings: MeetingTime[]
): Section {
  return {
    name: sectionName,
    type: "Lecture",
    teachMethod,
    sectionNumber: sectionName.replace(/\D/g, ""),
    meetingTimes: meetings,
    instructors: [],
    currentEnrolment: 0,
    maxEnrolment: 100,
    currentWaitlist: 0,
    waitlistInd: "N",
    cancelInd: "N",
    enrolmentInd: "",
    tbaInd: "N",
    openLimitInd: "",
    deliveryModes: [{ session: "20269", mode: "INPER" }],
    subTitle: "",
    notes: [],
    enrolmentControls: [],
    linkedMeetingSections: null,
  };
}

function meeting(
  day: 1 | 2 | 3 | 4 | 5 | 6 | 7,
  start: string,
  end: string,
  sessionCode: string,
): MeetingTime {
  return {
    start: { day, millisofday: hhmmToMillis(start) },
    end: { day, millisofday: hhmmToMillis(end) },
    building: {
      buildingCode: "BA",
      buildingRoomNumber: "1130",
      buildingRoomSuffix: "",
      buildingUrl: "",
      buildingName: null,
    },
    sessionCode,
    repetitionTime: "ONCE_A_WEEK",
  };
}

function hhmmToMillis(hhmm: string): number {
  const [hours, minutes] = hhmm.split(":").map(Number);
  return ((hours ?? 0) * 60 + (minutes ?? 0)) * 60_000;
}

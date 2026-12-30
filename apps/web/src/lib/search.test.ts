import type {
  Course,
  DayNumber,
  DeliveryMode,
  MeetingTime,
  Section,
  SectionCode,
} from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";
import { createScheduleFitFilter } from "./schedule-fit";
import { splitResultsByTerm } from "./term";
import { courseKey } from "./timetable";
import {
  DEFAULT_SEARCH_FILTERS,
  type CourseSearchFilters,
  countActiveFilters,
  createCourseSearch,
  getCourseBreadthCodes,
  getCourseDeliveryModes,
  getCourseLevel,
  getEngineeringElectives,
  timetableElectiveTypes,
  getSearchFaculty,
  hasActiveFilters,
  hasAvailableSpace,
  isWaitlistable,
  searchCourses,
} from "./search";

describe("course search", () => {
  it("indexes course text and applies the filter pipeline", () => {
    const courses = [
      makeCourse({
        code: "CSC108H1",
        sectionCode: "F",
        name: "Introduction to Computer Programming",
        departmentCode: "CSC",
        breadthCode: "BR=5",
        instructor: "Ada Lovelace",
        deliveryMode: "INPER",
        day: 1,
        currentEnrolment: 45,
        maxEnrolment: 120,
        waitlistInd: "Y",
        description: "<p>Learn programming with Python.</p>",
      }),
      makeCourse({
        code: "MAT135H1",
        sectionCode: "S",
        name: "Calculus I",
        departmentCode: "MAT",
        breadthCode: "BR=1",
        instructor: "Emmy Noether",
        deliveryMode: "SYNC",
        day: 2,
        currentEnrolment: 100,
        maxEnrolment: 100,
        waitlistInd: "N",
        description: "<p>Differential calculus.</p>",
      }),
    ];
    const index = createCourseSearch(courses);

    expect(
      searchCourses(index, "program", DEFAULT_SEARCH_FILTERS).map(
        (course) => course.code,
      ),
    ).toEqual(["CSC108H1"]);

    expect(
      searchCourses(index, "", {
        ...DEFAULT_SEARCH_FILTERS,
        departments: ["CSC"],
        levels: ["100"],
        sectionCodes: ["F"],
        deliveryModes: ["INPER"],
        creditWeights: [0.5],
        breadthCodes: ["BR=5"],
        instructor: "lovelace",
        days: [1],
        availableSpace: true,
        waitlistable: true,
      }).map((course) => course.code),
    ).toEqual(["CSC108H1"]);
  });
});

describe("faculty and schedule filters", () => {
  const arts: Course = {
    ...csc108Course,
    breadths: [
      ...csc108Course.breadths,
      {
        org: { code: "APSC" },
        breadthTypes: [
          { kind: "ELECTIVE", code: "HSS" },
          { kind: "ELECTIVE", code: "CS" },
        ],
      },
    ],
  };
  const engineering: Course = {
    ...csc108Course,
    id: "APS501H1-F",
    code: "APS501H1",
    faculty: { code: "APSC", name: "Engineering" },
    department: { code: "APS", name: "Applied Science" },
    cmCourseInfo: { ...csc108Course.cmCourseInfo!, breadthRequirements: [] },
    breadths: [
      {
        org: { code: "APSC" },
        breadthTypes: [
          { kind: "ELECTIVE", code: "CS" },
          { kind: "ELECTIVE", code: "NSC" },
        ],
      },
    ],
    sections: [{ ...csc108Course.sections[0]!, meetingTimes: [makeMeeting(2)] }],
  };
  const catalog = createCourseSearch([arts, engineering]);

  function search(filters: Partial<CourseSearchFilters>, query = "") {
    return searchCourses(catalog, query, { ...DEFAULT_SEARCH_FILTERS, ...filters });
  }

  it("includes both faculties by default and supports 500-level courses", () => {
    expect(hasActiveFilters(DEFAULT_SEARCH_FILTERS)).toBe(false);
    expect(search({})).toEqual([arts, engineering]);
    expect(search({ faculty: "ARTSC" })).toEqual([arts]);
    expect(search({ faculty: "APSC" }, "  ")).toEqual([engineering]);
    expect(search({ levels: ["500"] })).toEqual([engineering]);
    expect(search({ faculty: "ARTSC", levels: ["500"] })).toEqual([]);
    expect(search({ faculty: "APSC", levels: ["500"] })).toEqual([engineering]);
  });

  it("excludes the browse faculty from active filter counts", () => {
    const filters = { ...DEFAULT_SEARCH_FILTERS, faculty: "APSC" } as const;
    expect(getSearchFaculty("", filters)).toBe("APSC");
    expect(hasActiveFilters(filters)).toBe(false);
    expect(countActiveFilters({ ...filters, fitsSchedule: true })).toBe(1);
    expect(getSearchFaculty("", { ...filters, fitsSchedule: true })).toBe("APSC");
    expect(getSearchFaculty("python", filters)).toBe("all");
    expect(getSearchFaculty("", { ...filters, departments: ["CSC"] })).toBe("all");
  });

  it("searches both faculties by text, code, department and breadth", () => {
    expect(search({ faculty: "ARTSC" }, "programming")).toEqual([arts, engineering]);
    expect(search({ faculty: "APSC" }, "csc108")).toEqual([arts]);
    expect(search({ faculty: "ARTSC" }, "APS501H1")).toEqual([engineering]);
    expect(search({ faculty: "APSC", departments: ["CSC"] })).toEqual([arts]);
    expect(search({ faculty: "ARTSC", departments: ["APS"] })).toEqual([engineering]);
    expect(search({ faculty: "APSC", breadthCodes: ["BR=5"] })).toEqual([arts]);
    expect(search({ faculty: "ARTSC", levels: ["100"] }, "APS501H1")).toEqual([]);
  });

  it("puts every exact offering above code mentions and preserves term scope", () => {
    const mention = {
      ...arts,
      name: "APS501H1 APS501H1 APS501H1",
      cmCourseInfo: { ...csc108Course.cmCourseInfo!, description: "APS501H1" },
    };
    const winter: Course = { ...engineering, id: "APS501H1-S", sectionCode: "S" };
    const courses = [mention, engineering, winter];
    const index = createCourseSearch(courses);
    const byKey = new Map(courses.map((course) => [courseKey(course), course]));

    for (const query of ["aps501h1", "APS501", " APS 501 "]) {
      const results = searchCourses(index, query, {
        ...DEFAULT_SEARCH_FILTERS,
        faculty: "ARTSC",
      });
      expect(results).toEqual([engineering, winter, mention]);
      expect(splitResultsByTerm(results, byKey, "winter")).toEqual({
        inTerm: [winter],
        otherTermOnly: 1,
      });
    }
  });

  it("ranks subjects and spaced graduate codes above mentions", () => {
    const mention = { ...arts, name: "APS APS APS CDP CDP 1000H" };
    const graduate = { ...arts, id: "graduate", code: "CDP1000H" };
    const index = createCourseSearch([mention, engineering, graduate]);
    expect(searchCourses(index, "aps", DEFAULT_SEARCH_FILTERS)[0]).toBe(engineering);
    expect(searchCourses(index, "cdp 1000h", DEFAULT_SEARCH_FILTERS)[0]).toBe(graduate);
    expect(getCourseLevel(graduate)).toBe("1000");
    expect(getCourseLevel({ ...arts, code: "CSC099Y1" })).toBeNull();
  });

  it("uses calendar breadth categories before stale timetable tags", () => {
    const course = {
      ...arts,
      cmCourseInfo: {
        ...arts.cmCourseInfo!,
        breadthRequirements: ["Society and its Institutions (3)", "BR=1"],
      },
    };
    expect(getCourseBreadthCodes(course)).toEqual(["BR=1", "BR=3"]);
    expect(getCourseBreadthCodes({ ...course, cmCourseInfo: null })).toEqual(["BR=5"]);
  });

  it("filters on actual credit weights and excludes zero-credit electives", () => {
    const zero = { ...arts, maxCredit: 0, minCredit: 0 };
    const lab = { ...engineering, maxCredit: 0.15, minCredit: 0.15 };
    const index = createCourseSearch([zero, lab]);
    expect(getEngineeringElectives(zero)).toEqual([]);
    expect(getCourseBreadthCodes(zero)).toEqual([]);
    expect(searchCourses(index, "", { ...DEFAULT_SEARCH_FILTERS, creditWeights: [0.15] }))
      .toEqual([lab]);
  });

  it("uses explicit delivery modes even when meetings are TBA", () => {
    const tba: Section = { ...arts.sections[0]!, meetingTimes: [], tbaInd: "Y" };
    const online: Section = { ...tba, deliveryModes: [{ session: "20269", mode: "ASYNC" }] };
    expect(getCourseDeliveryModes({ ...arts, sections: [tba, { ...online, cancelInd: "Y" }] }))
      .toEqual(["INPER"]);
    expect(getCourseDeliveryModes({ ...arts, sections: [tba, online] }))
      .toEqual(["ASYNC", "INPER"]);
  });

  it("ignores cancelled meeting days and instructors", () => {
    const lecture = arts.sections[0]!;
    const course: Course = {
      ...arts,
      sections: [
        { ...lecture, meetingTimes: [makeMeeting(1)], instructors: [] },
        {
          ...lecture,
          cancelInd: "Y",
          meetingTimes: [makeMeeting(2)],
          instructors: [{ firstName: "Ada", lastName: "Lovelace" }],
        },
      ],
    };
    const index = createCourseSearch([course]);
    expect(searchCourses(index, "", { ...DEFAULT_SEARCH_FILTERS, days: [2] })).toEqual([]);
    expect(searchCourses(index, "", { ...DEFAULT_SEARCH_FILTERS, instructor: "Ada" }))
      .toEqual([]);
  });

  it("requires an active primary section for seats and waitlists", () => {
    const lecture: Section = {
      ...arts.sections[0]!,
      currentEnrolment: 1,
      maxEnrolment: 10,
      waitlistInd: "Y",
    };
    const course: Course = {
      ...arts,
      primaryWaitlistable: false,
      sections: [
        { ...lecture, cancelInd: "Y" },
        { ...lecture, openLimitInd: "C" },
        { ...lecture, teachMethod: "TUT" },
        { ...lecture, currentEnrolment: 10, waitlistInd: "N" },
      ],
    };
    expect(hasAvailableSpace(course)).toBe(false);
    expect(isWaitlistable(course)).toBe(false);
    expect(hasAvailableSpace({ ...course, sections: [lecture] })).toBe(true);
    expect(isWaitlistable({ ...course, sections: [lecture] })).toBe(true);
  });

  it("matches any selected Engineering elective across both faculties", () => {
    const cs = { engineeringElectives: ["CS"] };
    expect(search(cs)).toEqual([arts, engineering]);
    expect(search({ engineeringElectives: ["HSS"] })).toEqual([arts]);
    expect(search({ engineeringElectives: ["NSC"] })).toEqual([engineering]);
    expect(search({ engineeringElectives: ["NSC", "HSS"] })).toEqual([arts, engineering]);
    expect(search({ ...cs, faculty: "APSC" })).toEqual([arts, engineering]);
    expect(search({ ...cs, breadthCodes: ["BR=5"] })).toEqual([arts]);
    expect(search({ faculty: "ARTSC", engineeringElectives: ["NSC"] })).toEqual([engineering]);
  });

  it("deduplicates only recognized APSC electives and keeps breadth separate", () => {
    const course = {
      ...arts,
      breadths: [
        ...arts.breadths,
        { org: { code: "ARTSC" }, breadthTypes: [{ kind: "ELECTIVE", code: "NSC" }] },
        { breadthTypes: [{ kind: "ELECTIVE", code: "NSC" }] },
        { org: { code: "APSC" }, breadthTypes: null },
        {
          org: { code: "APSC" },
          breadthTypes: [
            null,
            { kind: "BREADTH", code: "NSC" },
            { kind: "ELECTIVE", code: "CS" },
            { kind: "ELECTIVE", code: "OTHER" },
          ],
        },
      ],
    };
    expect(getEngineeringElectives(course)).toEqual(["CS", "HSS"]);
    expect(getCourseBreadthCodes(course)).toEqual(["BR=5"]);
  });

  it("makes Faculty listings discoverable without inventing a timetable designation", () => {
    const course = { ...csc108Course, code: "ECO101H1", breadths: [] };
    expect(getEngineeringElectives(course)).toContain("CS");
    expect(timetableElectiveTypes(course)).toEqual([]);
    expect(getEngineeringElectives({ ...course, maxCredit: 0 })).toEqual([]);
  });

  it("ignores time conflicts when disabled or no sections are selected", () => {
    const scheduleFit = createScheduleFitFilter([
      {
        courseKey: "MAT135H1:F",
        courseCode: "MAT135H1",
        sectionCode: "F",
        teachMethod: "LEC",
        section: arts.sections[0]!,
      },
    ]);
    const filters = {
      ...DEFAULT_SEARCH_FILTERS,
      engineeringElectives: ["CS"],
      fitsSchedule: true,
    };
    expect(countActiveFilters(filters)).toBe(2);
    expect(searchCourses(catalog, "", filters, scheduleFit)).toEqual([engineering]);
    expect(searchCourses(catalog, "", filters)).toEqual([arts, engineering]);
    expect(searchCourses(catalog, "", DEFAULT_SEARCH_FILTERS, scheduleFit)).toEqual([
      arts,
      engineering,
    ]);
  });
});

function makeCourse({
  code,
  sectionCode,
  name,
  departmentCode,
  breadthCode,
  instructor,
  deliveryMode,
  day,
  currentEnrolment,
  maxEnrolment,
  waitlistInd,
  description,
}: {
  code: string;
  sectionCode: SectionCode;
  name: string;
  departmentCode: string;
  breadthCode: string;
  instructor: string;
  deliveryMode: DeliveryMode;
  day: DayNumber;
  currentEnrolment: number;
  maxEnrolment: number;
  waitlistInd: "Y" | "N";
  description: string;
}): Course {
  return {
    id: `${code}-${sectionCode}`,
    code,
    sectionCode,
    name,
    campus: "St. George",
    sessions: ["20269"],
    faculty: { code: "ARTSC", name: "Arts & Science" },
    department: { code: departmentCode, name: departmentCode },
    maxCredit: 0.5,
    minCredit: 0.5,
    breadths: [{ breadthTypes: [{ code: breadthCode }] }],
    notes: [],
    cmCourseInfo: {
      description,
      prerequisitesText: null,
      corequisitesText: null,
      exclusionsText: null,
      recommendedPreparation: null,
      levelOfInstruction: "undergraduate",
      breadthRequirements: [],
      distributionRequirements: [],
      division: "ARTSC",
    },
    sections: [
      makeSection({
        name: "LEC0101",
        teachMethod: "LEC",
        instructor,
        deliveryMode,
        day,
        currentEnrolment,
        maxEnrolment,
        waitlistInd,
      }),
    ],
    primaryTeachMethod: "LEC",
    fullyOnline: deliveryMode !== "INPER",
    primaryWaitlistable: waitlistInd === "Y",
    primaryFull: currentEnrolment >= maxEnrolment,
    cancelInd: "N",
  };
}

function makeSection({
  name,
  teachMethod,
  instructor,
  deliveryMode,
  day,
  currentEnrolment,
  maxEnrolment,
  waitlistInd,
}: {
  name: string;
  teachMethod: string;
  instructor: string;
  deliveryMode: DeliveryMode;
  day: DayNumber;
  currentEnrolment: number;
  maxEnrolment: number;
  waitlistInd: "Y" | "N";
}): Section {
  const [firstName = "", lastName = ""] = instructor.split(" ");

  return {
    name,
    type: "Lecture",
    teachMethod,
    sectionNumber: "0101",
    meetingTimes: [makeMeeting(day)],
    instructors: [{ firstName, lastName }],
    currentEnrolment,
    maxEnrolment,
    currentWaitlist: waitlistInd === "Y" ? 5 : 0,
    waitlistInd,
    cancelInd: "N",
    enrolmentInd: "Y",
    tbaInd: "N",
    openLimitInd: "N",
    deliveryModes: [{ session: "20269", mode: deliveryMode }],
    subTitle: "",
    notes: [],
    enrolmentControls: [],
    linkedMeetingSections: null,
  };
}

function makeMeeting(day: DayNumber): MeetingTime {
  return {
    start: { day, millisofday: 10 * 60 * 60 * 1000 },
    end: { day, millisofday: 11 * 60 * 60 * 1000 },
    building: {
      buildingCode: "BA",
      buildingRoomNumber: "1130",
      buildingRoomSuffix: "",
      buildingUrl: "",
      buildingName: "Bahen Centre",
    },
    sessionCode: "20269",
    repetitionTime: "ONCE_A_WEEK",
  };
}

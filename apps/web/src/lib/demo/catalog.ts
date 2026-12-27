import { FALL_2026, WINTER_2027, type Course, type DayNumber, type Section } from "@better-ttb/shared";
import { BREADTH_NAMES, type BreadthCategory } from "@/lib/degree/breadth";
import type { CatalogArtifact } from "@/stores/catalog";

// Fictional sections, enrolment and meeting times. Each offering has two
// lecture choices so the generator, variations and map work without live data.
type Offering = [
  code: string,
  name: string,
  term: "F" | "S",
  days: [DayNumber, DayNumber],
  hour: number,
  building: string,
  prerequisites?: string,
];

const offerings: Offering[] = [
  ["CSC207H1", "Software Design", "F", [1, 3], 10, "BA", "CSC148H1"],
  ["MAT235H1", "Multivariable Calculus I", "F", [1, 3], 13, "MP", "MAT136H1"],
  ["CSC236H1", "Introduction to the Theory of Computation", "F", [2, 4], 9, "SF", "CSC165H1"],
  ["STA237H1", "Probability, Statistics and Data Analysis I", "F", [2, 4], 12, "SS", "MAT136H1"],
  ["PHL245H1", "Modern Symbolic Logic", "F", [5, 3], 15, "UC"],
  ["CSC209H1", "Software Tools and Systems Programming", "S", [1, 3], 9, "BA", "CSC207H1"],
  ["MAT236H1", "Multivariable Calculus II", "S", [1, 3], 12, "MC", "MAT235H1"],
  ["CSC263H1", "Data Structures and Analysis", "S", [2, 4], 10, "MP", "CSC236H1; STA237H1"],
  ["MAT246H1", "Concepts in Abstract Mathematics", "S", [2, 4], 14, "SS", "MAT136H1"],
  ["CSC300H1", "Computers and Society", "S", [5, 3], 15, "UC", "0.5 credit in CSC"],
  ["CSC108H1", "Introduction to Computer Programming", "F", [2, 4], 10, "BA"],
  ["CSC148H1", "Introduction to Computer Science", "S", [1, 3], 10, "BA", "CSC108H1"],
  ["CSC165H1", "Mathematical Expression and Reasoning", "S", [2, 4], 9, "MP"],
  ["MAT135H1", "Calculus I", "F", [1, 3], 9, "MC"],
  ["MAT136H1", "Calculus II", "S", [2, 4], 12, "MC", "MAT135H1"],
  ["MAT223H1", "Linear Algebra I", "F", [1, 3], 14, "MP"],
  ["MAT224H1", "Linear Algebra II", "S", [1, 3], 11, "MP", "MAT223H1"],
  ["PSY100H1", "Introductory Psychology", "F", [3, 5], 10, "SS"],
  ["ECO101H1", "Principles of Microeconomics", "F", [2, 4], 13, "SS"],
  ["BIO120H1", "Adaptation and Biodiversity", "F", [1, 5], 12, "ES"],
  ["CSC343H1", "Introduction to Databases", "F", [2, 4], 14, "BA", "CSC207H1"],
  ["CSC373H1", "Algorithm Design and Analysis", "F", [1, 3], 11, "SF", "CSC263H1"],
  ["CSC384H1", "Introduction to Artificial Intelligence", "S", [2, 5], 13, "BA", "CSC263H1"],
  ["CSC311H1", "Introduction to Machine Learning", "F", [1, 4], 11, "BA", "CSC207H1; MAT223H1; STA237H1"],
  [
    "MAT244H1",
    "Introduction to Ordinary Differential Equations",
    "F",
    [3, 5],
    13,
    "MP",
    "MAT136H1; MAT223H1",
  ],
  ["STA238H1", "Probability, Statistics and Data Analysis II", "S", [1, 4], 10, "SS", "STA237H1"],
  ["MAT301H1", "Groups and Symmetries", "S", [2, 4], 9, "MC", "MAT224H1"],
  ["MAT344H1", "Introduction to Combinatorics", "F", [3, 5], 11, "MC", "MAT223H1"],
];

const subjects: Record<string, [string, BreadthCategory]> = {
  MAT: ["Mathematics", 5],
  CSC: ["Computer Science", 5],
  STA: ["Statistical Sciences", 5],
  PHL: ["Philosophy", 2],
  PSY: ["Psychology", 2],
  ECO: ["Economics", 3],
  BIO: ["Biology", 4],
};

function makeCourse(
  [code, name, sectionCode, days, hour, building, prerequisites]: Offering,
  index: number,
): Course {
  const session = sectionCode === "F" ? FALL_2026 : WINTER_2027;
  const subject = code.slice(0, 3);
  const [department, breadth] = subjects[subject]!;
  const sections = ["0101", "0201"].map((number, slot): Section => {
    const start = (hour + slot * 2) * 3_600_000;
    const full = slot === 1 && index % 4 === 0;
    return {
      name: "LEC" + number,
      sectionNumber: number,
      type: "Lecture",
      teachMethod: "LEC",
      meetingTimes: days.map((day, i) => ({
        start: { day, millisofday: start },
        end: { day, millisofday: start + (2 - i) * 3_600_000 },
        sessionCode: session,
        repetition: "WEEKLY",
        repetitionTime: "ONCE_A_WEEK",
        building: {
          buildingCode: building,
          buildingRoomNumber: String(101 + index + slot),
          buildingName: null,
          buildingRoomSuffix: "",
          buildingUrl: "",
        },
      })),
      instructors: [
        slot ? { firstName: "Morgan", lastName: "Vale" } : { firstName: "Alex", lastName: "Park" },
      ],
      maxEnrolment: 120,
      currentEnrolment: full ? 120 : 60 + ((index * 17 + slot * 31) % 60),
      currentWaitlist: full ? 8 : 0,
      waitlistInd: full ? "Y" : "N",
      cancelInd: "N",
      enrolmentInd: "E",
      tbaInd: "N",
      openLimitInd: "N",
      deliveryModes: [{ session, mode: "INPER" }],
      subTitle: "",
      notes: [],
      enrolmentControls: [],
      linkedMeetingSections: null,
    };
  });
  return {
    id: `demo-${code}-${sectionCode}`,
    code,
    name,
    sectionCode,
    campus: "St. George",
    sessions: [session],
    faculty: { code: "ARTSC", name: "Faculty of Arts and Science" },
    department: { code: subject, name: department },
    minCredit: 0.5,
    maxCredit: 0.5,
    breadths: [{ code: `BR=${breadth}` }],
    notes: [],
    cancelInd: "N",
    cmCourseInfo: {
      description: "Sample offering for Demo Mode. Times, instructors and availability are simulated.",
      prerequisitesText: prerequisites ?? null,
      corequisitesText: null,
      exclusionsText: null,
      recommendedPreparation: null,
      levelOfInstruction: "undergraduate",
      breadthRequirements: [`${BREADTH_NAMES[breadth]} (${breadth})`],
      distributionRequirements: [],
      division: "Faculty of Arts and Science",
    },
    sections,
    primaryTeachMethod: "LEC",
    fullyOnline: false,
    primaryWaitlistable: false,
    primaryFull: false,
  };
}

export function demoCatalog(sessions: string[]): CatalogArtifact {
  const courses = offerings
    .map(makeCourse)
    .filter((course) => course.sessions.some((session) => sessions.includes(session)));
  return { sessions, courses, total: courses.length, scrapedAt: new Date().toISOString() };
}

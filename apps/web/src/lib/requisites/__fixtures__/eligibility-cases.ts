import type { Course, SectionCode } from "@better-ttb/shared";

import type { EligibilityContext, EligibilityStatus } from "../eligibility-types";

// 2026–27 timetable wording, with synthetic histories and answers read from the rules.
// Keep these independent of both the input catalogue and the parser's confidence.
function offering(
  code: string,
  sectionCode: SectionCode,
  prerequisitesText: string,
  corequisitesText = "",
  recommendedPreparation = "",
) {
  return {
    code, sectionCode, id: code, maxCredit: 0.5,
    faculty: { code: code.endsWith("3") ? "SCAR" : code.endsWith("5") ? "ERIN" : code === "ESC180H1" ? "APSC" : "ARTSC" },
    cmCourseInfo: { prerequisitesText, corequisitesText, recommendedPreparation },
  } as Course;
}

const web = offering("CSC309H1", "S",
  '<p>CSC209H1/ CSC209H5/ CSCB09H3</p> <p><strong>Prerequisite for Faculty of Applied Science and Engineering students:</strong> <a href="https://engineering.calendar.utoronto.ca/course/ESC180H1">ESC180H1</a>/ <a href="https://engineering.calendar.utoronto.ca/course/ESC190H1">ESC190H1</a>/ (<a href="https://engineering.calendar.utoronto.ca/course/APS105H1">APS105H1</a>, <a href="https://engineering.calendar.utoronto.ca/course/ECE244H1">ECE244H1</a>)</p>',
  "", "CSC343H1");
const algorithms = offering("CSC265H1", "F",
  "<p>minimum of 70% in CSC240H1/ (minimum of 85% in CSC236H1/ minimum of 85% in CSC236H5/ minimum of 85% in CSCB36H3, MAT377H1/ STA237H1/ STA247H1/ STA255H1/ STA257H1) </p> <p>Notes: Students who have completed CSC240H1 must enrol in MAT377H1/ STA237H1/ STA247H1/ STA255H1/ STA257H1 concurrently with CSC265H1, if they have not already completed one of those courses. Students who have completed additional 200- or 300-level Mathematics courses may submit a prerequisite waiver request for permission to complete the statistics requirement as a co-requisite or to consider other courses as appropriate preparation for CSC265H1.</p>");
const hardware = offering("CSC258H1", "F",
  "<p>(60% or higher in (CSC148H1/ CSC148H5/ CSCA48H3), 60% or higher in (CSC165H1/ CSC240H1/ MAT102H5/ MATA67H3/ CSCA67H3))/ 60% or higher in CSC111H1</p>");
const finance = offering("APM466H1", "S", "APM346H1, STA347H1", "STA457H1");
const permission = offering("EST421H1", "F", "Permission of instructor");
const management = offering("RSM301H1", "F", "9.0 credits, Cumulative GPA of at least 2.70");
const vision = offering("CSC420H5", "F", "<p>CSC263H5 and (CSC338H5 or CGPA 3.5)</p>");
const software = offering("CSCB07H3", "F",
  "CSCA48H3 and [CGPA of at least 3.5, or enrolment in a CSC Subject POSt, or enrolment in a non-CSC Subject POSt for which this specific course is a program requirement]");
software.notes = [{
  name: "Course Note", type: "COURSE",
  content: "Students who do not require this course for their program must meet additional Cumulative GPA (CGPA) requirements:<br>" +
    "* A student who is not in a CSC program and does not have a CGPA of at least 3.5 may not take any B- level CSC course, with exception of CSCB20H3.<br>" +
    "* A student who is not in a CSC program and does not have a CGPA of at least 3.5 may not take any C- or D-level CSC course.",
}];
const ballot = offering("CSC491H1", "S", "", "<p>CSC454H1/ CSC2527H</p>");
ballot.notes = [{
  name: "Course Note", type: "COURSE",
  content: "This is a balloted course, meaning to be considered, students must submit an application describing relevant interests, experience, and skills and academic history.",
}];

function profile(
  course: Course,
  name: string,
  completed: EligibilityContext["completed"],
  expected: EligibilityStatus | EligibilityStatus[],
  context: Partial<EligibilityContext> = {},
) {
  return {
    course, name, expected: Array.isArray(expected) ? expected : [expected],
    context: { completed, historyComplete: true, permissions: new Set<string>(), planned: [], ...context },
  };
}

const engineering = { faculty: "APSC" };
const arts = { faculty: "ARTSC" };
const fallStats = { planned: [{ courseCode: "STA237H1", sectionCode: "F" }] } as const;
const prerequisites = { APM346H1: null, STA347H1: null };
const nineCredits = {
  HIS102Y1: null, HIS103Y1: null, HIS208Y1: null, HIS220Y1: null, HIS250Y1: null,
  HIS265Y1: null, HIS280Y1: null, HIS282Y1: null, HIS295Y1: null,
};

// The published timetable offers STA237 in fall and STA255 in winter. A
// stale STA247 pin must not be mistaken for an available companion.
export const companionOfferings = [
  offering("ESC180H1", "F", ""),
  offering("STA237H1", "F", ""),
  offering("STA255H1", "S", ""),
  offering("STA457H1", "S", ""),
];

export const eligibilityCases = [
  profile(web, "engineering", { ESC180H1: 75 }, "met", engineering),
  profile(web, "engineering fall plan", {}, "on-track", {
    ...engineering, planned: [{ courseCode: "ESC180H1", sectionCode: "F" }],
  }),
  profile(web, "arts", { ESC180H1: 75 }, "missing", arts),
  profile(web, "unknown faculty", { ESC180H1: 75 }, "review"),
  profile(web, "engineering incomplete pair", { APS105H1: null }, "missing", engineering),
  profile(web, "engineering pair", { APS105H1: null, ECE244H1: null }, "met", engineering),
  profile(web, "ordinary route", { CSC209H1: null }, "met", arts),
  profile(web, "ordinary route in engineering", { CSC209H1: null }, "missing", engineering),

  profile(algorithms, "missing companion", { CSC240H1: 75 }, "missing"),
  profile(algorithms, "unconfirmed companion history", { CSC240H1: 75 }, "review", { historyComplete: false }),
  profile(algorithms, "passed companion", { CSC240H1: 75, STA247H1: null }, "met"),
  profile(algorithms, "concurrent companion", { CSC240H1: 75 }, "on-track", fallStats),
  profile(algorithms, "late companion", { CSC240H1: 75 }, "missing", {
    planned: [{ courseCode: "STA255H1", sectionCode: "S" }],
  }),
  profile(algorithms, "unavailable companion", { CSC240H1: 75 }, "missing", {
    planned: [{ courseCode: "STA247H1", sectionCode: "F" }],
  }),
  profile(algorithms, "prior statistics required", { CSC236H1: 85 }, "missing", fallStats),
  profile(algorithms, "prior statistics passed", { CSC236H1: 85, STA247H1: null }, "met"),

  profile(hardware, "at threshold", { CSC148H1: 65, CSC165H1: 60 }, "met"),
  profile(hardware, "below threshold", { CSC148H1: 65, CSC165H1: 59 }, "missing"),
  profile(hardware, "unknown grade", { CSC148H1: 65, CSC165H1: null }, "grade-pending"),
  profile(hardware, "cross-campus thresholds", { CSCA48H3: 60, MAT102H5: 60 }, "met"),
  profile(hardware, "below first threshold", { CSCA48H3: 59, MAT102H5: 95 }, "missing"),
  profile(hardware, "independent alternative", { CSC148H1: 65, CSC165H1: null, CSC111H1: 60 }, "met"),

  profile(finance, "missing corequisite", prerequisites, "missing"),
  profile(finance, "concurrent corequisite", prerequisites, "on-track", {
    planned: [{ courseCode: "STA457H1", sectionCode: "S" }],
  }),
  profile(permission, "unconfirmed permission", {}, "review"),
  profile(permission, "reported permission", {}, "met", { permissions: new Set(["EST421H1"]) }),
  profile(management, "unknown cumulative GPA", nineCredits, "review"),
  profile(management, "at cumulative GPA threshold", nineCredits, "met", { cumulativeGpa: 2.7 }),
  profile(management, "below cumulative GPA threshold", nineCredits, "missing", { cumulativeGpa: 2.69 }),
  profile(vision, "GPA alternative", { CSC263H5: 70 }, "met", { cumulativeGpa: 3.5 }),
  profile(vision, "course alternative", { CSC263H5: 70, CSC338H5: 70 }, "met", { cumulativeGpa: 2.5 }),
  profile(software, "GPA sufficient for the program notice", { CSCA48H3: 80 }, "met", { cumulativeGpa: 3.5 }),
  profile(software, "program exemption unknown", { CSCA48H3: 80 }, "review", { cumulativeGpa: 3.49 }),
  profile(ballot, "application still required", { CSC454H1: 75 }, "review"),
];

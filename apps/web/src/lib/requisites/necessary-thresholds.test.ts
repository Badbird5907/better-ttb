import type { Course } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { courseRequirements } from "./conditions";
import { evaluateEligibility, evaluateRule } from "./eligibility";
import type { EligibilityContext } from "./eligibility-types";
import { buildRequisiteGraph } from "./graph";

function offering(code: string, prerequisitesText: string, timetable = "", corequisitesText = "") {
  return {
    code, sectionCode: "S", cmCourseInfo: { prerequisitesText, corequisitesText },
    notes: [{ name: "Course Note", type: "COURSE", content: timetable }],
  } as Course;
}

function check(course: Course, codes = "", options: Partial<EligibilityContext> = {}) {
  const completed = Object.fromEntries(codes.split(" ").filter(Boolean).map((item) => {
    const [code, grade] = item.split(":");
    return [code, grade ? Number(grade) : null];
  }));
  const planned = options.planned?.map(({ courseCode: code, sectionCode }) => ({ code, sectionCode } as Course)) ?? [];
  const graph = buildRequisiteGraph([course, ...planned]);
  const context = { completed, historyComplete: true, planned: [], permissions: new Set<string>(), ...options };
  if (course.cmCourseInfo?.recommendedPreparation) {
    return evaluateRule(courseRequirements(course, graph).recprep.root, "recprep", course, graph, context);
  }
  return evaluateEligibility(course, graph, context);
}

const lower = "HIS103Y1 POL200Y1 HIS208Y1 HIS220Y1 HIS250Y1 HIS265Y1 HIS280Y1 HIS282Y1 HIS295Y1";

describe("levels stated inside course descriptions", () => {
  it("CSE443H1 needs a further 300+ course and still needs a Core Group check", () => {
    const course = offering("CSE443H1", "CSE240H1/NEW240Y1 and an additional 0.5 Critical Studies in Equity and Solidarity Core Group 300+ level course.");
    expect(check(course, "CSE240H1").status).toBe("missing");
    expect(check(course, "NEW240Y1 CSE241Y1").status).toBe("missing");
    expect(check(course, "CSE240H1 CSE342H1").status).toBe("review");
    expect(check(course, "NEW240Y1 CSE440H1").status).toBe("review");
    expect(check(course, "CSE240H1", { historyComplete: false }).status).toBe("review");
  });

  it("AFR450Y1 allows either level and an independent named alternative", () => {
    const course = offering("AFR450Y1", "AFR150Y1 or any 200-level or 300-level Group A Course.");
    expect(check(course, "HIS103Y1 HIS440H1").status).toBe("missing");
    expect(check(course, "AFR150Y1").status).toBe("met");
    expect(check(course, "HIS220Y1").status).toBe("review");
    expect(check(course, "HIS330H1").status).toBe("review");
  });

  it("EAS415H1 applies A- only to the 300-level option", () => {
    const course = offering("EAS415H1", "Completion of a 300-level Korean course with a minimum grade of A- OR any 400-level Korean language course. Short application and interview required.");
    expect(check(course).status).toBe("missing");
    expect(check(course, "EAS310Y1:79").status).toBe("missing");
    expect(check(course, "EAS310Y1:80").status).toBe("review");
    expect(check(course, "EAS310Y1").status).toBe("review");
    expect(check(course, "EAS410Y1:55").status).toBe("review");
  });

  it.each([
    ["ANT462H1", "ANT207H1 and any 300-level course in Society, Culture and Language", "ANT207H1", "ANT330H1"],
    ["ESS491H1", "Completion of the required 300-level courses, and enrollment in a relevant program and permission of the department.", "ESS220H1", "ESS310H1"],
    ["CLA310H5", "Prerequisite for CLA students: (CLA231H5 or CLA233H5) and for RLG students: any pertinent RLG course at the 200+ level.", "RLG101H5", "RLG205H5"],
  ])("%s rules out a history without the required level", (code, text, short, extra) => {
    const course = offering(code, text);
    expect(check(course, short).status).toBe("missing");
    expect(check(course, short + " " + extra).status).toBe("review");
  });

  it.each([
    ["EUR301H1", "A 100-level European history course"],
    ["HMB490Y1", "A 300-level science lab course"],
    ["POL404H5", "POL320Y5 or other 300-level coursework relevant to the course theme"],
    ["SOC305H5", "200-level course on race and ethnicity"],
  ])("%s retains the level in recommended preparation", (code, text) => {
    const course = offering(code, "");
    course.cmCourseInfo!.recommendedPreparation = text;
    expect(check(course, "HIS440H1").status).toBe("missing");
    expect(check(course, "HIS103Y1 HIS220Y1 HIS330H1").status).toBe("review");
  });

  it("HPS480H1 retains the list of programs and the minimum within their credits", () => {
    const course = offering("HPS480H1", "9.0 credits, including 1.5 credits from courses that count toward the History and Philosophy of Science (HPS), Science, Technology and Society (STS), History, or Philosophy programs of study. Of these 1.5 credits, at least a 0.5 credit at the 300-level.");
    expect(check(course, lower).status).toBe("missing");
    expect(check(course, lower + " HIS440H1").status).toBe("missing");
    expect(check(course, "HIS330H1").status).toBe("missing");
    const enough = check(course, lower + " HIS330H1");
    expect(enough.status).toBe("review");
    expect(enough.reasons.join(" ")).toContain("Science, Technology and Society (STS), History, or Philosophy");
  });

  it("ANTC03H3 needs a full B-level credit as well as permission", () => {
    const course = offering("ANTC03H3", "Permission of the instructor and ANTA01H3 and ANTA02H3 and [one B-level full credit in Anthropology in the appropriate sub-field (biological or cultural)].");
    const allowed = { permissions: new Set([course.code]) };
    const short = "ANTA01H3 ANTA02H3 ANTB19H3";
    expect(check(course, short + " ANTC09H3", allowed).status).toBe("missing");
    expect(check(course, short + " ANTB20H3", allowed).status).toBe("review");
  });
});

it("ECE496Y1 counts distinct courses and reserves ECE472H1 on the second route", () => {
  const course = offering("ECE496Y1", "Students taking capstone must have successfully completed 7 technical elective courses, or 6 technical elective courses plus ECE472H1.");
  const six = "ECE231H1 ECE241H1 ECE244H1 ECE302H1 ECE311H1 ECE472H1";
  expect(check(course, "ECE472H1").status).toBe("missing");
  expect(check(course, six).status).toBe("missing");
  expect(check(course, six + " ECE472H1").status).toBe("missing");
  expect(check(course, six + " ECE318H1").status).toBe("review");
  expect(check(course, six.replace("ECE472H1", "ECE318H1 ECE320H1")).status).toBe("review");
  expect(check(course, six, { planned: [{ courseCode: "ECE318H1", sectionCode: "F" }] }).status).toBe("review");
});

it("GGR431H1 keeps the ten-credit total when another course might substitute", () => {
  const course = offering("GGR431H1", "10.0 credits including GGR221H1/GGR251H1",
    "Other courses may meet the prerequisite at the discretion of the instructor.");
  expect(check(course).status).toBe("missing");
  expect(check(course, "GGR221H1").status).toBe("missing");
  expect(check(course, lower + " ENG140Y1").status).toBe("review");
  expect(check(course, lower + " GGR221H1 GGR251H1").status).toBe("met");
});

const ant = "ANTA01H3 ANTA02H3 ANTB11H3 ANTB12H3 ANTB14H3 ANTB15H3 ANTB19H3 ANTB20H3 ANTB22H3 ANTB31H3 ANTB36H3 ANTB42H3 ANTB44H3";

it.each([
  ["CITC14H3", ", including at least 1.5 credits", "Environmental Studies", "ESTB01H3 ESTB02H3 ESTB04H3"],
  ["CITC15H3", ", including at least 1.5 credits", "Economics for Management Studies, Management", "MGAB01H3 MGAB02H3 MGAB03H3"],
  ["CITC12H3", " including: CITB04H3 and at least 1.0 other credits", "Economics for Management Studies, Management", "CITB04H3 MGAB01H3 MGAB02H3"],
])("%s recognizes published UTSC fields at the specified level", (code, amount, fields, courses) => {
  const course = offering(code, "8.0 credits" + amount + " at the B-level from City Studies, Human Geography, " +
    fields + ", Political Science, or Sociology");
  expect(check(course, courses + " " + ant).status).toBe("met");
  expect(check(course, courses + " " + ant.split(" ").slice(1).join(" ")).status).toBe("missing");
  expect(check(course, courses.replace(/\S+$/, "ANTA03H3") + " " + ant).status).toBe("review");
});

it("BIOB97H3 rejects excess completed credits, keeping the disputed boundary for review", () => {
  const course = offering("BIOB97H3", "",
    "Please note you may only enroll in this course if you have completed less than 11.0 degree credits at the time of enrolment.",
    "BIOB11H3 and at least one of BIOB10H3, BIOB34H3, BIOB38H3,BIOB50H3, BIOB51H3");
  course.cmCourseInfo!.note = "Have completed no more than 11 credits towards a degree program at the time of enrolment.";
  const eleven = ant + " BIOB10H3 BIOB11H3 BIOB12H3 BIOB34H3 BIOB50H3 BIOB51H3 BIOC12H3 BIOC13H3 BIOA01H3";
  expect(check(course, eleven + " BIOA02H3").status).toBe("missing");
  expect(check(course, eleven).status).toBe("review");
  expect(check(course, eleven, { planned: [{ courseCode: "BIOA02H3", sectionCode: "F" }] }).status).toBe("review");
  const below = eleven.replace("BIOA01H3", "");
  expect(check(course, below, { planned: [{ courseCode: "BIOA02H3", sectionCode: "F" }] }).status).toBe("met");
  expect(check(course, below, { historyComplete: false }).status).toBe("review");
});

it("PHLC05H3 enforces additional credits even when the focus needs review", () => {
  const course = offering("PHLC05H3", "Any 4.5 credits and [an additional 1.5 credits in PHL courses, of which 0.5 credit must be from the Value Theory area of focus – see Table 1.0 for reference]");
  const short = "PHLA10H3 PHLA11H3 PHLB17H3 LINA01H3 LINA02H3 LINB06H3 LINB09H3 MATA31H3 MATA37H3";
  expect(check(course, short).status).toBe("missing");
  expect(check(course, short + " ANTA01H3 ANTA02H3").status).toBe("missing");
  expect(check(course, short + " ANTA01H3 ANTA02H3 ANTB19H3").status).toBe("review");
});

it("does not add a course count to a credit requirement under review", () => {
  const course = offering("PHLC05H3", "Two LIN courses and an additional 1.5 credits in PHL courses, of which 0.5 credit must be from the Value Theory area of focus");
  expect(check(course, "LINA01H3 LINA02H3 PHLA10H3 PHLA11H3 PHLB17H3").status).toBe("review");
});

import type { Course } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { evaluateEligibility } from "./eligibility";
import type { EligibilityContext } from "./eligibility-types";
import { buildRequisiteGraph } from "./graph";
import { parseRequisite } from "./parse";
import { evaluateReq, type CompletedCourses } from "./satisfies";

function prerequisite(code: string, prerequisitesText: string, others: Course[] = []) {
  const course = { code, sectionCode: "S", cmCourseInfo: { prerequisitesText } } as Course;
  const graph = buildRequisiteGraph([course, ...others]);
  return (completed: CompletedCourses, context: Partial<EligibilityContext> = {}) =>
    evaluateEligibility(course, graph, { completed, historyComplete: true, planned: [], permissions: new Set(), ...context });
}

describe("averages over a minimum number of credits", () => {
  it.each(["HIS498H1", "HIS499Y1"])("%s checks mixed marks even with an extra credit", (code) => {
    const check = prerequisite(code, "Minimum 80% over 3.0 HIS credits at the 200-level or above");
    const marks = { HIS208Y1: 90, HIS220Y1: 90, HIS250Y1: 79 };
    expect(check({ ...marks, HIS265Y1: 79 }).status).toBe("met");
    expect(check({ ...marks, HIS265Y1: 71 }).status).toBe("met");
    expect(check({ ...marks, HIS265Y1: 70 }).status).toBe("review");
    expect(check({ ...marks, HIS265Y1: null }).status).toBe("review");
    expect(check({ ...marks, HIS250Y1: 90, HIS265Y1: 55 }).status).toBe("review");
    expect(check({ ...marks, HIS220Y1: 70, HIS265Y1: 70 }).status).toBe("missing");
  });

  it("CRI205H1 weights half and full credits when bounding the combined average", () => {
    const text = "2.0 credits from ECO/HIS/PHL/POL/PSY/SOC with a combined average of at least 70%";
    const { root } = parseRequisite(text, { courseCode: "CRI205H1", kind: "recprep" });
    const marks = { HIS220Y1: 69, HIS241H1: 69 };
    expect(evaluateReq(root, { ...marks, HIS208Y1: 90 })).toBe("met");
    expect(evaluateReq(root, { ...marks, HIS208Y1: 73 })).toBe("met");
    expect(evaluateReq(root, { ...marks, HIS208Y1: 72 })).toBe("unknown");
    expect(evaluateReq(root, { ...marks, HIS208Y5: 90 })).toBe("unknown");
  });

  it("BMS394H1 resolves the included B+ average while retaining program review", () => {
    const check = prerequisite("BMS394H1", "Students must be enrolled in a BMS Major program and have completed " +
      "6.0 credits including at least 3.0 BMS credits with at least a B+ average");
    const done = { HIS103Y1: null, POL200Y1: null, HIS208Y1: null, BMS100H1: 90, BMS201H1: 90,
      BMS301H1: 90, BMS302H1: 90, BMS314H1: 90, BMS316H1: 76, BMS331H1: 76 };
    expect(check(done)).toMatchObject({ status: "review", reasons: ["Students must be enrolled in a BMS Major program"] });
  });
});

it("STA357H1 only waits for a mark that could bring the pair to 80%", () => {
  const check = prerequisite("STA357H1", "STA257H1/ STA237H1(80%), MAT257Y1/ MAT237Y1/ MAT235Y1(80%)/ " +
    "[(MAT235H1, MAT236H1) (average of both must be 80%)]");
  const marks = { STA257H1: 85, MAT235H1: 55, MAT236H1: null };
  expect(check(marks).status).toBe("missing");
  expect(check({ ...marks, MAT235H1: null, MAT236H1: 59 }).status).toBe("missing");
  expect(check({ ...marks, MAT235H1: 60 }).status).toBe("grade-pending");
  expect(check({ ...marks, MAT235H1: 60, MAT236H1: 100 }).status).toBe("met");
  expect(check({ ...marks, MAT237Y1: 70 }).status).toBe("met");
});

describe("graded credits from another campus", () => {
  it.each(["STA496H1", "STA497H1"])("%s distinguishes transfer review from a pending local mark", (code) => {
    const check = prerequisite(code, "At least 1.0 STA credit at the 300+ level with a minimum grade of 80% in each course");
    const away = { STA302H5: 80, STA304H5: 80 };
    expect(check(away).status).toBe("review");
    expect(check({ ...away, HIS208Y1: null }).status).toBe("review");
    expect(check({ ...away, STA302H1: null }).status).toBe("review");
    expect(check({ ...away, STA302H1: null, STA304H1: 80 }).status).toBe("grade-pending");
    expect(check({ ...away, STA304H5: 79 }).status).toBe("missing");
    expect(check({ STA302H1: 80, STA304H1: null }).status).toBe("grade-pending");
    expect(check({ STA302H1: 80, STA304H1: 80 }).status).toBe("met");
  });

  it("MAT405H5 distinguishes an additional transfer from a planned local half credit", () => {
    const check = prerequisite("MAT405H5", "MAT257Y5 or [(MAT224H5 or MAT240H5) and MAT236H5 and " +
      "at least 0.5 additional credit of MAT at the 300+ level with a mark of at least 65%]",
      [{ code: "MAT301H5", sectionCode: "F" } as Course]);
    const prior = { MAT224H5: 80, MAT236H5: 80 };
    expect(check({ ...prior, MAT301H1: 80 }).status).toBe("review");
    expect(check({ ...prior, MAT301H1: 64 }).status).toBe("missing");
    expect(check({ ...prior, MAT301H5: 65 }).status).toBe("met");
    expect(check(prior, { planned: [{ courseCode: "MAT301H5", sectionCode: "F" }] }).status).toBe("grade-pending");
  });

  it("MAT334H5 retains the local alternatives alongside a possible transfer", () => {
    const check = prerequisite("MAT334H5", "MAT257Y5 or [(MAT232H5 or MAT233H5) and (MAT202H5 or MAT240H5 or " +
      "0.5 additional credit of MAT at the 300+ level with a mark of at least 60%)]");
    const marks = { MAT232H5: 75, MAT301H1: 80 };
    expect(check(marks).status).toBe("review");
    expect(check({ ...marks, MAT240H5: 75 }).status).toBe("met");
  });
});

describe("PSYB90H3", () => {
  const program = "enrolment in a Psychology, Mental Health Studies, Neuroscience or Psycholinguistics program";
  const check = prerequisite("PSYB90H3", "[PSYA01H3 and PSYA02H3 with at least an 80% average across both courses] " +
    "and [a minimum of 4.0 and maximum of 9.5 overall credits completed] and [cGPA of 3.0 or higher] " +
    "and [" + program + "] and permission of the proposed supervisor. *");
  const other = { LINA01H3: null, LINA02H3: null, LINB06H3: null, LINB09H3: null, MATA31H3: null, MATA37H3: null };
  const permission = { permissions: new Set(["PSYB90H3"]) };

  it("requires an 80% average across both courses while preserving independent conditions", () => {
    expect(check({ ...other, PSYA01H3: 79, PSYA02H3: 79 }, permission).status).toBe("missing");
    const passing = check({ ...other, PSYA01H3: 70, PSYA02H3: 90 }, permission);
    expect(passing.status).toBe("review");
    expect(passing.reasons.join(" ")).not.toMatch(/average/i);
    expect(check({ PSYA01H3: 90, PSYA02H3: 90 }, permission).status).toBe("missing");
  });

  it("keeps the four program alternatives together and supervisor permission separate", () => {
    const marks = { ...other, PSYA01H3: 90, PSYA02H3: 90 };
    expect(check(marks, permission).reasons).toEqual(["cGPA of 3.0 or higher", program]);
    expect(check(marks).reasons).toContain("permission of the proposed supervisor.");
    expect(check(marks, { ...permission, cumulativeGpa: 3 }).reasons).toEqual([program]);
    expect(check(marks, { ...permission, cumulativeGpa: 2.99 }).status).toBe("missing");
  });
});

describe("reported cumulative GPA", () => {
  it("retains the BBA Extra condition on MGEB12H3 when the CGPA threshold is met", () => {
    const condition = "BBA students who have completed STAB22H3 after August 2012 or STAB23H3 ARE REQUIRED to take MGEB11H3 as EXTRA before enrolling themselves into MGEB12H3";
    const target = {
      code: "MGEB12H3", sectionCode: "S",
      cmCourseInfo: { prerequisitesText: "MGEA02H3 and MGEA06H3 and [MGEB11H3 or STAB57H3]" },
      notes: [{ type: "COURSE", name: "Course Note", content:
        "Students not in the program, including Minors in Economics, ARE REQUIRED to have a CGPA of 2.0 or better if they want to enroll in in MGEB02H3, MGEB06H3, MGEB11H3, MGEB12H3, MGEC02H3, MGEC06H3, and MGEC11H3.<br>" + condition }],
    } as unknown as Course;
    const graph = buildRequisiteGraph([target]);
    const context = {
      completed: { MGEA02H3: null, MGEA06H3: null, STAB57H3: null },
      historyComplete: true, planned: [], permissions: new Set<string>(), cumulativeGpa: 3,
    };
    expect(evaluateEligibility(target, graph, context).status).toBe("met");
    for (const code of ["STAB22H3", "STAB23H3"]) {
      expect(evaluateEligibility(target, graph, {
        ...context, completed: { ...context.completed, [code]: null },
      })).toMatchObject({ status: "review", reasons: [condition] });
    }
    expect(evaluateEligibility(target, graph, { ...context, historyComplete: false }).status).toBe("review");
  });

  it("checks the RSM301H1 credit minimum and cumulative GPA independently", () => {
    const check = prerequisite("RSM301H1", "9.0 credits, Cumulative GPA of at least 2.70");
    const nine = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`HIS10${i}Y1`, 95]));
    expect(check(nine).status).toBe("review");
    expect(check(nine, { cumulativeGpa: 2.7 }).status).toBe("met");
    expect(check({}, { cumulativeGpa: 4 }).status).toBe("missing");
    expect(check({}, { cumulativeGpa: 4, historyComplete: false }).status).toBe("review");
    expect(check(nine, { cumulativeGpa: 2.69, historyComplete: false }).status).toBe("missing");
    for (const cumulativeGpa of [-1, NaN, Infinity, 4.1]) expect(check(nine, { cumulativeGpa }).status).toBe("review");
  });

  it("keeps CSC420H5's GPA route interchangeable only with CSC338H5", () => {
    const check = prerequisite("CSC420H5", "CSC263H5 and (CSC338H5 or CGPA 3.5)");
    expect(check({ CSC263H5: null }, { cumulativeGpa: 3.5 }).status).toBe("met");
    expect(check({ CSC263H5: null }, { cumulativeGpa: 3.49 }).status).toBe("missing");
    expect(check({ CSC263H5: null, CSC338H5: null }, { cumulativeGpa: 0 }).status).toBe("met");
    expect(check({ CSC338H5: null }, { cumulativeGpa: 4 }).status).toBe("missing");
  });

  it("requires permission as well as the reported minimum", () => {
    const check = prerequisite("HLTD71Y3", "HLTB15H3 and STAB23H3 and a minimum CGPA of 3.0 and permission of the faculty supervisor");
    const done = { HLTB15H3: null, STAB23H3: null };
    const permissions = new Set(["HLTD71Y3"]);
    expect(check(done, { cumulativeGpa: 4 }).status).toBe("review");
    expect(check(done, { permissions }).status).toBe("review");
    expect(check(done, { cumulativeGpa: 0, permissions }).status).toBe("missing");
    expect(check(done, { cumulativeGpa: 3, permissions }).status).toBe("met");
  });

  it("uses the UTSC notice for the right level without assuming a student's program", () => {
    const heading = "Students who do not require this course for their program must meet additional Cumulative GPA (CGPA) requirements:";
    const b = "* A student who is not in a CSC program and does not have a CGPA of at least 3.5 may not take any B- level CSC course, with exception of CSCB20H3.";
    const cd = "* A student who is not in a CSC program and does not have a CGPA of at least 3.5 may not take any C- or D-level CSC course.";
    const course = {
      code: "CSCC09H3", sectionCode: "F", cmCourseInfo: {
        prerequisitesText: "CSCB09H3 and [CGPA 3.5 or enrolment in a CSC Subject POSt]",
        corequisitesText: "CSCC43H3",
      },
    } as Course;
    function check(cumulativeGpa: number, lines = [heading, b, cd]) {
      const target = { ...course, notes: [{ type: "COURSE", name: "Course Note", content: lines.join("<br>") }] };
      return evaluateEligibility(target, buildRequisiteGraph([target]), {
        completed: { CSCB09H3: null, CSCC43H3: null }, historyComplete: true, planned: [], permissions: new Set(), cumulativeGpa,
      });
    }
    expect(check(3.5).status).toBe("met");
    expect(check(3.49).status).toBe("review");
    expect(check(3.49).reasons).toContain(heading + " " + cd);
    expect(check(3.5, [heading, b, cd.replace("3.5", "3.6")]).status).toBe("review");
    expect(check(4, [heading, b]).status).toBe("review");
  });

  it("checks an explicit minimum in the offering note even when the calendar field is empty", () => {
    const course = {
      code: "AAA300H1", sectionCode: "S",
      cmCourseInfo: { prerequisitesText: "", note: "Students must have a cumulative GPA of at least 2.7." },
    } as Course;
    const graph = buildRequisiteGraph([course]);
    const context = { completed: {}, historyComplete: true, planned: [], permissions: new Set<string>() };
    expect(evaluateEligibility(course, graph, context).status).toBe("review");
    expect(evaluateEligibility(course, graph, { ...context, cumulativeGpa: 2.7 }).status).toBe("met");
    expect(evaluateEligibility(course, graph, { ...context, cumulativeGpa: 2.6 }).status).toBe("missing");
  });

  it("can resolve an Economics notice with a sufficient GPA but keeps program exemptions open", () => {
    const note = "Students not in the program, including Minors in Economics, ARE REQUIRED to have a CGPA of 2.0 or better if they want to enroll in in MGEB02H3, MGEB06H3, and MGEC11H3.";
    const course = {
      code: "MGEB02H3", sectionCode: "F", cmCourseInfo: { prerequisitesText: "", note },
    } as Course;
    const graph = buildRequisiteGraph([course]);
    const context = { completed: {}, historyComplete: true, planned: [], permissions: new Set<string>() };
    expect(evaluateEligibility(course, graph, { ...context, cumulativeGpa: 2 }).status).toBe("met");
    expect(evaluateEligibility(course, graph, { ...context, cumulativeGpa: 1.9 }).status).toBe("review");
  });

  it.each([
    "Minimum cGPA of 3.0 in CHM program courses.",
    "Minimum GPA of 3.5 in APM and MAT courses.",
    "last AGPA of 3.2.",
    "GPA of 3.3 or higher over the last 5.0 credit equivalents completed",
    "Fourth year standing in an Economics Program and recommended CGPA to be determined annually.",
  ])("keeps the scope of %s open", (text) => {
    const check = prerequisite("AAA400H1", text);
    for (const cumulativeGpa of [0, 4]) expect(check({}, { cumulativeGpa }).status).toBe("review");
  });
});

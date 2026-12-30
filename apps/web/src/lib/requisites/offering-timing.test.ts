import type { Course, SectionCode } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { collectCourseCodes, isGroupNode, type ReqNode } from "./ast";
import { courseRequirements } from "./conditions";
import { evaluateEligibility, evaluateRule } from "./eligibility";
import type { EligibilityContext } from "./eligibility-types";
import { buildRequisiteGraph } from "./graph";

function offering(code: string, sectionCode: SectionCode, prerequisitesText: string, corequisitesText = "", note = "", content = "") {
  return {
    code, sectionCode, cmCourseInfo: { prerequisitesText, corequisitesText, note },
    notes: [{ type: "COURSE", content }],
  } as unknown as Course;
}

function check(course: Course, done = "", pins: EligibilityContext["planned"] = [], permission = false, historyComplete = true) {
  const graph = buildRequisiteGraph([course, ...pins.map(({ courseCode, sectionCode }) => offering(courseCode, sectionCode, ""))]);
  const context: EligibilityContext = {
    completed: Object.fromEntries(done.split(" ").filter(Boolean).map((code) => [code, 90])),
    planned: pins, historyComplete, permissions: new Set(permission ? [course.code] : []),
  };
  const requirements = courseRequirements(course, graph);
  return {
    ...evaluateEligibility(course, graph, context), requirements,
    // Details and degree paths evaluate each chip independently of its parent.
    chip(node: ReqNode) { return evaluateRule(node, "coreq", course, graph, context).status; },
  };
}

const pin = (courseCode: string, sectionCode: SectionCode) => ({ courseCode, sectionCode });

it("keeps a mandatory ballot application separate from courses, sections and permission", () => {
  const ballot = "This is a balloted course, meaning to be considered, students must submit an application describing relevant interests, experience, and skills and academic history.";
  const course = offering("CSC491H1", "S", "", "CSC454H1/ CSC2527H", "", ballot);
  expect(check(course).status).toBe("missing");
  const planned = [pin("CSC454H1", "F")];
  expect(check(course, "", planned, true)).toMatchObject({
    status: "review", reasons: [ballot], coreq: { status: "on-track" }, requirements: { permission: false },
  });
  const other = offering("CSC491H1", "F", "", "CSC454H1/ CSC2527H", "", "Students must enrol in PRA5101.");
  expect(check(other, "", planned).status).toBe("on-track");
});

function leaves(node: ReqNode | null): ReqNode[] {
  return !node ? [] : isGroupNode(node) ? node.children.flatMap(leaves) : [node];
}

describe("explicit deadlines on individual courses", () => {
  it("DRM300Y1 needs the concurrent course or a Group A check after completion", () => {
    const course = offering("DRM300Y1", "Y", "Minimum 70% in required courses: DRM101Y1, DRM200Y1",
      "DRM220Y1 or any course from Group A if DRM220Y1 is complete");
    const done = "DRM101Y1 DRM200Y1";
    expect(check(course, done).status).toBe("missing");
    expect(check(course, done, [pin("DRM220Y1", "Y")]).status).toBe("on-track");
    expect(check(course, done, [pin("DRM220Y1", "S")]).status).toBe("missing");
    const prior = done + " DRM220Y1";
    expect(check(course, prior)).toMatchObject({ status: "review", reasons: ["any course from Group A"], options: [] });
    expect(check(course, prior, [pin("DRM220Y1", "Y")]).status).toBe("review");
    expect(check(course, done).requirements.coreq.notes).toContain(course.cmCourseInfo!.corequisitesText);
    expect(check(course, done, [], false, false).status).toBe("review");
  });

  it.each(["F", "S"] as const)("MGT325H5 %s requires the exemption before the start", (term) => {
    const course = offering("MGT325H5", term, "MGT220H5 and MGT223H5 and (MGT224H5 or MGT225H5) and MGT231H5 and MGT232H5",
      "<p>MGT321H5 and MGT322H5* and MGT323H5</p> <p>*Students who have completed MGT224H5 are required to enrol in MGT322H5 as corequisite or prerequisite. Students who have completed MGT225H5 do not require MGT322H5 as corequisite or prerequisite.</p>");
    const common = "MGT220H5 MGT223H5 MGT231H5 MGT232H5 MGT321H5 MGT323H5";
    const done = common + " MGT224H5";
    const result = check(course, done, [pin("MGT225H5", term)]);
    expect(result.status).toBe("missing");
    expect(result.reasons.join(" ")).toContain("MGT225H5 before MGT325H5");
    const exemption = leaves(result.requirements.coreq.root).find((item) => item.type === "course" && item.code === "MGT225H5");
    expect(result.chip(exemption!)).toBe("missing");
    expect(check(course, common + " MGT225H5").status).toBe("met");
    expect(check(course, done + " MGT322H5").status).toBe("met");
    expect(check(course, done, [pin("MGT322H5", term)]).status).toBe("on-track");
    if (term === "S") expect(check(course, common, [pin("MGT225H5", "F")]).status).toBe("on-track");
  });

  it.each([
    ["F", "BIOC12H3", "BIOC20H3, BIOC32H3, or BIOC61H3"],
    ["S", "BIOC14H3", "BIOC34H3, BIOC39H3, BIOC40H3, or BIOC54H3"],
  ] as const)("BIOC90H3 %s requires actual concurrent enrolment", (term, companion, rest) => {
    const note = "In order to enroll in BIOC90H3, students must be concurrently enrolled in at least one of the following co-requisites [" + companion + ", " + rest + "].";
    const course = offering("BIOC90H3", term, "BIOB90H3", "", "", note);
    const result = check(course, "BIOB90H3 " + companion);
    expect(result.status).toBe("missing");
    expect(result.chip(leaves(result.requirements.coreq.root)[0]!)).toBe("missing");
    expect(result.reasons.join(" ")).not.toContain("before");
    expect(result.requirements.coreq.notes).toContain(note);
    expect(check(course, "BIOB90H3", [pin(companion, term)]).status).toBe("on-track");
    expect(check(course, "BIOB90H3", [pin(companion, term === "F" ? "S" : "F")]).status).toBe("missing");
    expect(check(course, "BIOB90H3", [{ ...pin(companion, term), previousYear: true }]).status).toBe("missing");
    expect(check(offering("BIOC90H3", term, "", companion), companion).status).toBe("met");
  });
});

describe("offering-specific admission routes", () => {
  it.each(["FREA", "FREB", "FREC"])("%s02H3 allows equivalence or placement", (stem) => {
    const code = stem + "02H3";
    const previous = stem + "01H3";
    const note = `You may enroll in ${code} if you have successfully completed ${previous} or its equivalent, or if you place in ${code} via the French Language Placement Test`;
    const course = offering(code, "S", previous, "", "", note);
    expect(check(course).status).toBe("review");
    expect(check(course).requirements.prereq.notes).toContain(note);
    expect(check(course, previous).status).toBe("met");
    expect(check(offering("FRED02H3", "S", previous, "", "", note)).status).toBe("missing");
  });

  it("HLTA20H3 accepts the published substitute before enrolment", () => {
    const note = "Students that have not taken Grade 12 Biology must enroll and successfully pass BIOA11H3 before enrolling in HLTA20H3.";
    const course = offering("HLTA20H3", "S", "Grade 12 Biology", "", note);
    expect(check(course, "BIOA11H3").status).toBe("met");
    expect(check(course, "", [pin("BIOA11H3", "F")]).status).toBe("on-track");
    expect(check(course, "", [pin("BIOA11H3", "S")]).status).toBe("review");
    const { prereq } = check(course).requirements;
    expect(prereq.notes).toContain(note);
    expect(prereq.confidence).toBe("partial");
    expect(collectCourseCodes(prereq.root)).toContain("BIOA11H3");
  });

  it("BIOD95H3 checks the project plan only for potentially shared instructors", () => {
    const course = offering("BIOD95H3", "F", "Satisfactory completion of 12.5 credits, of which at least 4.0 credits must be at the B- or C-level in BIO courses. Students must have permission of the instructor. In order to be eligible for BIOD95H3, with the same instructor as BIOD98Y3 or BIOD99Y3, the student and instructor must provide a plan that goes beyond the work of those courses.");
    const done = "BIOB10H3 BIOB11H3 BIOB12H3 BIOB34H3 BIOB50H3 BIOB51H3 BIOC12H3 BIOC13H3 BIOA01H3 BIOA02H3 CHMA10H3 CHMA11H3 CHMB41H3 MATA29H3 MATA35H3 ANTA01H3 ANTA02H3 ANTB14H3 ANTB15H3 ANTB19H3 ANTB20H3 ANTB22H3 ANTB31H3 ANTB36H3 ANTB42H3";
    expect(check(course, done, [], true).status).toBe("met");
    expect(check(course, done, [], true, false).status).toBe("review");
    expect(check(course, done + " BIOD98Y3", [], true).status).toBe("review");
    expect(check(course, done, [pin("BIOD99Y3", "Y")], true).status).toBe("review");
    expect(check(course, done).status).toBe("review");
    expect(check(course, done.slice(0, -9), [], true).status).toBe("missing");
  });

  it("MGOC10H3 allows only the named program to take the graduate course alongside", () => {
    const note = "Students enrolled in the Combined Degree Program with Master of Accounting and Finance may take MGOC10H3 and MAF2001H concurrently in the same term.";
    const course = offering("MGOC10H3", "F", "MGEB02H3 and [MGEB12H3 or MAF2001H] and [MGTA38H3 or (MGTA36H3)]", "", note);
    const done = "MGEB02H3 MGTA38H3";
    expect(check(course, done, [pin("MAF2001H", "F")])).toMatchObject({ status: "review", reasons: [expect.stringContaining("Combined Degree Program")] });
    expect(check(course, done, [pin("MAF2001H", "S")]).status).toBe("missing");
    expect(check(course, done, [pin("MGEB12H3", "F")]).status).toBe("missing");
    expect(check(course, done + " MAF2001H").status).toBe("met");
    expect(check({ ...course, sectionCode: "S" }, done, [pin("MAF2001H", "F")]).status).toBe("on-track");
  });

  it.each([["MGSC03H3", "MGHB02H3", "MGHB02H3"], ["MGSC05H3", "4.0 credits", "BIOB10H3 BIOB11H3 BIOB12H3 BIOB34H3 BIOB50H3 BIOB51H3 BIOC12H3 BIOC13H3"]])("%s scopes Public Policy to the named pair", (code, other, credits) => {
    const note = "POLB56H3 and POLB57H3 are prerequisites only for students enrolled in Public Policy programs";
    const course = offering(code, "S", other + " or [POLB56H3 and POLB57H3/(POLB50Y3)]", "", note);
    expect(check(course, "POLB56H3 POLB57H3").status).toBe("review");
    expect(check(course, "POLB56H3").status).toBe("missing");
    expect(check(course, credits).status).toBe("met");
    expect(check(course).requirements.prereq.notes).toContain(note);
  });

  it.each(["MGEB02H3", "MGEB06H3", "MGEB11H3"])("%s keeps permission and the CGPA condition separate", (code) => {
    const math = code === "MGEB02H3" ? "[[MATA29H3 or MATA30H3]] and [[MATA33H3 or MATA35H3]]" : "[[MATA29H3 or MATA30H3] and [MATA33H3 or MATA35H3]]";
    const note = (code === "MGEB02H3" ? "1. Students who have completed " : "Students who have completed: ") +
      "[MGEA01H3 and MGEA05H3 and MATA34H3] or " + math + " may be admitted with the permission of the Academic Director, Economics.";
    const requirement = "Students not in the program ARE REQUIRED to have a CGPA of 2.0 or better if they want to enroll in " + code + ".";
    const course = offering(code, "F", "MGEA02H3 and MGEA06H3 and MATA34H3", "", note, requirement);
    const done = "MGEA01H3 MGEA05H3 MATA34H3";
    expect(check(course, done, [], true)).toMatchObject({ status: "review", reasons: [requirement], requirements: { permission: true } });
    expect(check(course, "MGEA01H3 MGEA05H3", [], true).status).toBe("missing");
    expect(check(course, "MGEA02H3 MGEA06H3 MATA34H3").reasons).toEqual([requirement]);
    const plain = { ...course, notes: [] };
    expect(check(plain, done).status).toBe("review");
    expect(check(plain, done, [], true).status).toBe("met");
    expect(check(plain, "MATA29H3 MATA33H3", [], true).status).toBe("review");
  });

  it("PHLB99H3 still needs philosophy credit even with permission", () => {
    const note = "This course is strongly recommended for students enrolled in the Specialist and Major program in Philosophy. It is open to students enrolled in the Minor program in Philosophy as well as all other students by permission of the instructor.";
    const course = offering("PHLB99H3", "F", "0.5 credit in PHL courses, excluding [PHLB50H3 and PHLB55H3]", "", note);
    expect(check(course, "PHLA10H3").status).toBe("review");
    expect(check(course, "PHLA10H3", [], true).status).toBe("met");
    expect(check(course, "PHLB50H3", [], true).status).toBe("missing");
  });

  it("MUZD81H3 requires director permission independent of the student's option", () => {
    const course = offering("MUZD81H3", "F", "Students in the Performance/research option must complete at least one course in performance at the C-level.", "", "",
      "Step 2: Meet with the Music Program Director to obtain permission to enroll in this course. You will be asked to choose a supervisor.");
    const result = check(course);
    expect(result.requirements.permission).toBe(true);
    expect(result.reasons.join(" ")).toContain("Music Program Director");
    const approved = check(course, "", [], true);
    expect(approved.status).toBe("review");
    expect(approved.reasons.join(" ")).not.toContain("Music Program Director");
  });
});

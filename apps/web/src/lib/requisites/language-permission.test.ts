import type { Course, SectionCode } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { courseRequirements } from "./conditions";
import { evaluateEligibility } from "./eligibility";
import type { EligibilityContext } from "./eligibility-types";
import { buildRequisiteGraph } from "./graph";

function offering(code: string, prerequisitesText: string, sectionCode: SectionCode = "F", note = ""): Course {
  return {
    code, sectionCode, faculty: { code: "ARTSC" },
    cmCourseInfo: { prerequisitesText },
    notes: [{ type: "COURSE", content: note }],
  } as Course;
}

function check(course: Course, ...catalogue: Course[]) {
  const graph = buildRequisiteGraph([course, ...catalogue]);
  const { prereq, permission } = courseRequirements(course, graph);
  function run(completed: EligibilityContext["completed"] = {}, approved = false, planned: EligibilityContext["planned"] = []) {
    return evaluateEligibility(course, graph, {
      completed, planned, historyComplete: true, permissions: new Set(approved ? [course.code] : []),
    });
  }
  return { run, prereq, permission };
}

describe("placement and prior language instruction", () => {
  it.each([["EAS152H1", "EAS151H1"], ["EAS253H1", "EAS252H1"]])("%s checks the year separately from the mark", (host, code) => {
    const raw = code + " (minimum of 60%) or equivalent as determined by the placement process. " +
      "Students who did not take the prerequisite in the same academic year must take the placement test.";
    const { run } = check(offering(host, raw, "S"), offering(code, ""));
    const fall = { courseCode: code, sectionCode: "F" as const };
    const current = run({}, false, [fall]);
    expect(current.status).toBe("grade-pending");
    expect(current.reasons.join(" ")).not.toContain("placement test");
    expect(run({}, false, [{ ...fall, previousYear: true }]).status).toBe("review");
    expect(run({ [code]: 70 }).status).toBe("review");
    expect(run({}, true).status).toBe("review");
  });

  const mandatory = "The placement test&nbsp;(<a href='/test'>https://www.french.utoronto.ca/placement-test</a>) " +
    "is mandatory for students who have not completed FSL222H1.";
  it("FRE210H1 keeps a separate placement condition even on the permission route", () => {
    const raw = "FSL221Y1/ FSL222H1/ FSL224H1/ FSL225H1. Students may also fulfill this prerequisite requirement " +
      "based on the results of their French Placement Test or by Department permission based on demonstration of native-like French proficiency.";
    const { run, prereq } = check(offering("FRE210H1", raw, "S", mandatory));
    expect(run({ FSL220H1: null, FSL224H1: null }).status).toBe("review");
    expect(run({}, true).status).toBe("review");
    expect(run({ FSL222H1: null }).status).toBe("met");
    expect(prereq.notes.join(" ")).toContain("mandatory for students who have not completed FSL222H1");
  });

  it("distinguishes FRE272H1's named exemption from FRE245H1's general alternative", () => {
    const raw = "FSL221Y1/FSL222H1. Students may also fulfill this prerequisite requirement based on the results of their French Placement Test.";
    const other = "The placement test is mandatory for students who do not have the prerequisites.";
    const done = { FSL221Y1: null };
    expect(check(offering("FRE272H1", raw, "F", mandatory)).run(done).status).toBe("review");
    expect(check(offering("FRE245H1", raw, "F", other)).run(done).status).toBe("met");
  });

  it.each([
    ["FSL320H1", "FSL221Y1", "FSL222H1"], ["FSL420H1", "FSL321Y1", "FSL322H1"], ["FSL442H1", "FSL421Y1", "FSL420H1"],
  ])("%s exempts only the named course", (host, other, exempt) => {
    const note = `If you have not completed ${exempt}, you&nbsp;<strong>must</strong> take the French Placement Test prior to enrolling in this course.`;
    const { run } = check(offering(host, other + "/" + exempt, "S", note));
    expect(run({ [other]: null }).status).toBe("review");
    expect(run({ [exempt]: null }).status).toBe("met");
  });

  it("FREA97H3 retains the Grade 10 context of the required placement test", () => {
    const raw = "Grade 9 French or FREA96H3 or placement in FREA97H3 based on the results of a department placement test.";
    const note = "If you have completed Grade 10 French or any level above Grade 10, you may not enroll in FREA97H3. " +
      "You must complete the French Language Placement Test found at https://www.utsc.utoronto.ca/dls/french-placement-test.";
    const { run } = check(offering("FREA97H3", raw, "S", note));
    expect(run({ FREA96H3: null }, true).status).toBe("review");
    expect(run({ FREA96H3: null }).reasons.join(" ")).toContain("Grade 10");
    expect(check(offering("FREA97H3", raw, "S", "Step 2: Complete the FREA97H3 placement survey."))
      .run({ FREA96H3: null }).status).toBe("met");
  });

  it("ITA250Y1 accepts documented prior instruction without assuming it from a subject code", () => {
    const course = offering("ITA250Y1", "ITA100Y1/ITA151Y1; Grade 11 and/or 12 Italian (U or M level), " +
      "or previous experience or instruction in Italian, or permission of the Department.", "Y");
    const beginner = offering("ITA100Y1", "", "Y");
    beginner.cmCourseInfo!.title = "Italian Language for Beginners";
    const { run } = check(course, beginner);
    expect(run({ ITA100Y1: 85 }).status).toBe("met");
    expect(run({ ITA151Y1: null }).status).toBe("review");
    expect(check(course).run({ ITA100Y1: 85 }).status).toBe("review");
  });
});

describe("permission wording and administrative notes", () => {
  it("DHU337H1 permission resolves the minor restriction alone", () => {
    const { run, permission } = check(offering("DHU337H1", "DHU235H1 and DHU236H1; " +
      "open to students not taking the Digital Humanities Minor by permission of the program coordinator."));
    const both = { DHU235H1: null, DHU236H1: null };
    expect(permission).toBe(true);
    expect(run(both, true).status).toBe("met");
    expect(run(both).status).toBe("review");
    expect(run({ DHU235H1: null }, true).status).toBe("missing");
  });

  it.each([["MGR200H1", "MGR100H1 and/or MGR101H1"], ["MGR201H1", "MGR200H1"]])(
    "%s accepts permission that includes the evaluation", (host, courses) => {
      const approval = "permission of instructor that includes language placement test evaluation";
      const { run, permission } = check(offering(host, courses + " or " + approval));
      expect(permission).toBe(true);
      expect(run().reasons.join(" ")).toContain(approval);
      expect(run({}, true).status).toBe("met");
      expect(run({ [courses.split(" ")[0]!]: null }).status).toBe("met");
      expect(check(offering(host, "permission of instructor and placement test")).run({}, true).status).toBe("review");
    },
  );

  it("HMB496Y1 keeps the website referral as guidance", () => {
    const referral = "please refer to the Human Biology Program website for more details";
    const { run, prereq } = check(offering("HMB496Y1", "Permission of the Human Biology Program; " + referral, "Y"));
    expect(run({}, true).status).toBe("met");
    expect(run().status).toBe("review");
    expect(prereq.notes).toContain(referral);
  });

  it.each(["F", "S"] as const)("GER490H1 keeps the entire permission deadline in %s", (term) => {
    const deadline = "permission needs to be obtained by May 1st for the Fall Term and by Nov. 1st for the Spring Term";
    const { run } = check(offering("GER490H1", "Advanced status: permission of the department. Note: " + deadline, term));
    expect(run().reasons).toContain(deadline);
    expect(run({}, true).reasons).toEqual(["Advanced status: permission of the department."]);
  });

  it.each(["ECE499H1", "ECE499Y1"])("%s preserves the approving officer's full title", (code) => {
    const title = "Approval of Associate Chair, Undergraduate";
    const { run } = check(offering(code, title));
    expect(run().reasons).toEqual([title]);
    expect(run({}, true).status).toBe("met");
    expect(check(offering(code, title + ", minimum GPA of 3.0")).run({}, true).status).toBe("review");
  });
});

it("RLG300H1 joins inline fragments before resolving catalogue abbreviations", () => {
  const raw = "<p><span><span>RLG200H</span><span>1</span></span></p>";
  const { run } = check(offering("RLG300H1", raw, "S"), offering("RLG200H1", ""));
  expect(run({ RLG200H1: null }).status).toBe("met");
  expect(run({}, false, [{ courseCode: "RLG200H1", sectionCode: "F" }]).status).toBe("on-track");
  expect(run({}, false, [{ courseCode: "RLG200H1", sectionCode: "S" }]).status).toBe("missing");
  expect(run().status).toBe("missing");
});

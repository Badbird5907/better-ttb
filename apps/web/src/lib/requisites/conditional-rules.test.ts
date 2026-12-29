import type { Course } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { buildRequisiteGraph } from "./graph";
import { parseRequisite } from "./parse";
import { evaluateReq } from "./satisfies";

function status(raw: string, done: string, kind: "recprep" | "prereq" = "prereq") {
  const completed = Object.fromEntries(done.split(" ").filter(Boolean).map((item) => {
    const [code, grade] = item.split(":");
    return [code, grade ? Number(grade) : null];
  }));
  return evaluateReq(parseRequisite(raw, { kind }).root, completed);
}

describe("restrictions after the course list", () => {
  it("keeps FSL220H1's prohibition beside the placement options", () => {
    const raw =
      "FSL121Y1/FSL122H1 or placement in FSL220H1 based on the results of the French Placement Test. Students who are fluent French speakers, whose command of the French language is equivalent to near-native proficiency are not permitted to take take this course.";
    expect(status(raw, "FSL122H1")).toBe("unknown");
    expect(status(raw, "FSL121Y1")).toBe("unknown");
    expect(status(raw, "")).toBe("unknown");
    // FSL122H1 has no such restriction.
    expect(status("FSL120H1 or placement in FSL122H1 based on the results of the French Placement Test.", "FSL120H1")).toBe("met");
  });

  it("keeps DRE362H5's possible portfolio requirement and the permission route", () => {
    const raw =
      "[4.0 full credits, including (DRE121H5 or ENG121H5) and (DRE122H5 or ENG122H5)] or permission of instructor. In some years, a portfolio submission will be required. Contact the undergraduate advisor for details.";
    expect(status(raw, "DRE121H5 DRE122H5 ECO200Y5 ECO202Y5 ENV100Y5")).toBe("unknown");
    expect(status(raw, "")).toBe("unknown");
    expect(parseRequisite(raw).notes).toEqual(["Contact the undergraduate advisor for details."]);
  });

  it("applies CSC265H1's concurrent enrolment note only to the CSC240H1 option", () => {
    const raw =
      "<p>minimum of 70% in CSC240H1/ (minimum of 85% in CSC236H1/ minimum of 85% in CSC236H5, MAT377H1/ STA237H1/ STA247H1/ STA255H1/ STA257H1)</p>" +
      "<p>Notes: Students who have completed CSC240H1 must enrol in MAT377H1/ STA237H1/ STA247H1/ STA255H1/ STA257H1 concurrently with CSC265H1, if they have not already completed one of those courses.</p>";
    expect(status(raw, "CSC240H1:70")).toBe("unknown");
    expect(status(raw, "CSC240H1:70 STA237H1")).toBe("met");
    expect(status(raw, "CSC240H1:69 STA237H1")).toBe("unmet");
    expect(status(raw, "CSC236H1:85")).toBe("unmet");
    expect(status(raw, "CSC236H1:85 MAT377H1")).toBe("met");
    expect(parseRequisite(raw).confidence).toBe("partial");
  });

  it("checks the course substitutions and total in CSC384H1's program exception", () => {
    const raw =
      "<p>CSC263H1/ CSC265H1, STA237H1/ STA247H1. Notes: students enrolled in ASMAJ1446A who have completed at least 9.0 credits may substitute CSC111H1/ (CSC148H1, CSC165H1/ (MAT148H1, MAT149H1)/ MAT137Y1) for CSC263H1 and STA220H1/ PSY201H1 for STA237H1.</p>" +
      "<p>Prerequisite for Applied Science and Engineering students: ECE345H1/ ECE358H1; ECE302H1/ STA286H1</p>";
    const eight = "AFR150Y1 AFR250Y1 ANT100Y1 ANT203Y1 ARH100Y1 BIO120H1 BIO130H1 ECO105Y1 ANA300Y1";
    expect(status(raw, `CSC111H1 STA220H1 ${eight}`)).toBe("unknown");
    expect(status(raw, `CSC148H1 MAT137Y1 PSY201H1 ${eight}`)).toBe("unknown");
    expect(status(raw, `CSC111H1 STA237H1 ${eight}`)).toBe("unknown");
    expect(status(raw, `CSC148H1 PSY201H1 ${eight}`)).toBe("unmet");
    expect(status(raw, "CSC111H1 STA220H1")).toBe("unmet");
    expect(status(raw, "CSC263H1 STA237H1")).toBe("met");
    expect(status(raw, "ECE345H1 ECE302H1")).toBe("met");
  });
});

describe("single-choice enumerations", () => {
  it("accepts any single course from GGRD38H3's recommended list", () => {
    const raw = "Any one of the following: GGRB13H3, GGRB21H3, GGRC24H3, GGRC25H3, GGRC26H3, GGRC28H3, and GGRD49H3.";
    expect(status(raw, "GGRB13H3", "recprep")).toBe("met");
    expect(status(raw, "GGRD49H3", "recprep")).toBe("met");
    expect(status(raw, "", "recprep")).toBe("unmet");
  });

  it("accepts each of FREC83H3's final choices and still requires the introductory pair or equivalent", () => {
    const raw = "[FREB01H3 and FREB02H3] or equivalent, and one of FREB22H3, FREB27H3 and FREB28H3 or equivalent.";
    for (const option of ["FREB22H3", "FREB27H3", "FREB28H3"]) {
      expect(status(raw, `FREB01H3 FREB02H3 ${option}`)).toBe("met");
    }
    expect(status(raw, "FREB01H3 FREB27H3")).toBe("unknown");
    expect(status(raw, "FREB01H3 FREB02H3")).toBe("unknown");
  });

  it.each([
    ["HMB322H1", "one of HMB202H1/ HMB203H1/ HMB204H1, one of BIO230H1/ BIO255H1, and PSL300H1", "HMB202H1 BIO230H1", "PSL300H1"],
    ["HMB437H1", "one of HMB265H1/ BIO260H1, one of BIO230H1/ BIO255H1, and BCH210H1", "HMB265H1 BIO230H1", "BCH210H1"],
  ])("still needs the standalone course after %s's slash choices", (_code, raw, before, last) => {
    expect(status(raw, before)).toBe("unmet");
    expect(status(raw, `${before} ${last}`)).toBe("met");
  });
});

describe("faculty exemptions in another field", () => {
  const economics = "(ECO101H1, ECO102H1)/ ECO105Y1";
  const engineering = "For students in the Faculty of Applied Science and Engineering: ";
  const exemption =
    "Faculty of Arts and Science pre-requisite requirements <u>do not apply</u> to the students in the Faculty of Applied Science and Engineering who choose to take this course.";

  it.each([
    ["MUN220H1", economics, "CHE249H1", "ECO105Y1"],
    ["MUN221H1", economics, "CHE249H1", "ECO105Y1"],
    ["MUN420H1", "PPG301H1/ MUN320H1", "MUN302H1", "MUN320H1"],
  ])("keeps %s's Engineering exemption conditional on faculty", (code, prerequisitesText, done, regular) => {
    const both = code === "MUN220H1";
    const corequisitesText =
      (both ? "<p>For students in the Faculty of Arts and Science: MUN221H1/ ECO200Y1</p>" : "") +
      `<p>${engineering}${done}</p><p>${both ? exemption.replace("pre-requisite", "co-requisite and pre-requisite") : exemption}</p>`;
    const graph = buildRequisiteGraph([
      { code, sectionCode: "F", cmCourseInfo: { prerequisitesText, corequisitesText } },
      { code: "ECO231H1", sectionCode: "F", cmCourseInfo: { prerequisitesText: economics } },
      { code: "ECO232H1", sectionCode: "F", cmCourseInfo: { prerequisitesText: economics } },
    ] as unknown as Course[]);
    const rules = graph.nodes.get(code)!.requisites;
    expect(evaluateReq(rules.prereq!.root, { [done]: null })).toBe("unknown");
    expect(evaluateReq(rules.coreq!.root, { [done]: null })).toBe("met");
    expect(evaluateReq(rules.prereq!.root, { [regular]: null })).toBe("met");
    // The same course in another offering can have different corequisite wording.
    const ordinary = parseRequisite(prerequisitesText, { courseCode: code, kind: "prereq" });
    expect(evaluateReq(ordinary.root, { [done]: null })).toBe("unmet");
    for (const other of ["ECO231H1", "ECO232H1"]) {
      expect(evaluateReq(graph.nodes.get(other)!.requisites.prereq!.root, { [done]: null })).toBe("unmet");
    }
  });
});

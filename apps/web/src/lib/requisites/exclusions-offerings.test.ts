import type { Course, SectionCode } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { buildRequisiteGraph, isRuledOut, isRuledOutForSection } from "./graph";

function offering(code: string, info: Record<string, unknown> = {}, sectionCode: SectionCode = "F", note = "") {
  return { code, sectionCode, cmCourseInfo: info, notes: [{ content: note }] } as Course;
}

function catalog(...courses: Course[]) {
  const graph = buildRequisiteGraph(courses);
  return {
    blocked: (code: string, ...taken: string[]) => isRuledOut(graph, code, new Set(taken)),
    planned(code: string, sectionCode: SectionCode, pins: Record<string, SectionCode>, ...taken: string[]) {
      const counted = new Set([...taken, ...Object.keys(pins)]);
      return isRuledOutForSection(graph, { code, sectionCode }, counted, new Map(Object.entries(pins)));
    },
  };
}

describe("exclusions in offering notes", () => {
  it("uses MAT387H5's fall note only for that offering, including reverse checks on pins", () => {
    const { blocked, planned } = catalog(
      offering("MAT387H5", {}, "F", "<p>Prerequisites: MAT244H5</p><p>Exclusions: MAT322H5 or MAT387H5 (Fall 2025)</p>"),
      offering("MAT387H5", {}, "S"),
    );
    expect(planned("MAT387H5", "F", {}, "MAT322H5")).toBe(true);
    expect(planned("MAT387H5", "F", {}, "MAT244H5")).toBe(false);
    expect(planned("MAT387H5", "S", {}, "MAT322H5")).toBe(false);
    expect(planned("MAT322H5", "S", { MAT387H5: "F" })).toBe(true);
    expect(planned("MAT322H5", "S", { MAT387H5: "S" })).toBe(false);
    expect(planned("MAT322H5", "F", { MAT387H5: "S" })).toBe(false);
    expect(blocked("MAT322H5", "MAT387H5")).toBe(false);
  });

  it("adds COPB33H3's unqualified exclusion and leaves dated completions unresolved", () => {
    const { blocked } = catalog(offering("COPB33H3", {
      exclusionsText: "COPB31H3 (if taken Fall 2020 or earlier)",
    }, "Y", "<br>Exclusion: COPD04H3; COPB31H3 prior to Fall 2021"));
    expect(blocked("COPB33H3", "COPD04H3")).toBe(true);
    expect(blocked("COPB33H3", "COPB31H3")).toBe(false);
  });

  it("keeps ENGC28H3's exclusion separate from the neighbouring recommendation", () => {
    const { blocked } = catalog(offering("ENGC28H3", {}, "S",
      "Prerequisite: Any 6.0 credits<br>Exclusion: ENG300Y<br>Recommended Preparation: ENGA01H3 and ENGA02H3",
    ));
    expect(blocked("ENGC28H3", "ENG300Y1")).toBe(true);
    expect(blocked("ENGC28H3", "ENGA01H3", "ENGA02H3")).toBe(false);
  });

  it("does not choose between multiple matches for an abbreviated note", () => {
    const { blocked } = catalog(
      offering("NROC60H3", { note: "Students may take only one of NROC60 or NROC63." }),
      offering("NROC63H3"), offering("NROC63Y3"),
    );
    expect(blocked("NROC60H3", "NROC63Y3")).toBe(false);
  });

  it.each([
    "3. Students may complete a maximum of 0.5 credits from [NROC60H3 or NROC63H3].",
    "Students may take only one of NROC60 or NROC63.",
  ])("applies the mutual NROC60H3 and NROC63H3 limit in both directions: %s", (text) => {
    const { blocked, planned } = catalog(
      offering("NROC60H3", { note: text }, "S"),
      offering("NROC63H3", {}, "F", text),
    );
    expect(blocked("NROC60H3", "NROC63H3")).toBe(true);
    expect(blocked("NROC63H3", "NROC60H3")).toBe(true);
    expect(planned("NROC63H3", "F", { NROC60H3: "S" })).toBe(true);
    expect(blocked("NROC60H3", "NROC69H3")).toBe(false);
  });

  it("applies LINC98H3's note only when it precedes LINB98H3", () => {
    const note = "1. Priority will be given to students in Linguistics. 2. Students who have taken the proposed course cannot enroll in LINB98H3. 3. Enrollment will depend on availability.";
    const { blocked, planned } = catalog(offering("LINC98H3", { note }));
    expect(blocked("LINB98H3", "LINC98H3")).toBe(true);
    expect(blocked("LINC98H3", "LINB98H3")).toBe(false);
    expect(planned("LINB98H3", "S", { LINC98H3: "F" })).toBe(true);
    expect(planned("LINC98H3", "F", { LINB98H3: "S" })).toBe(true);
    expect(planned("LINB98H3", "F", { LINC98H3: "F" })).toBe(false);
    expect(planned("LINC98H3", "Y", { LINB98H3: "S" })).toBe(false);
    expect(planned("LINC98H3", "S", { LINB98H3: "F" })).toBe(false);
  });
});

describe("published course classifications", () => {
  it.each([
    ["BIO400Y5", "Students may not have concurrent enrolment in any other internship, research, or ROP course."],
    ["BIO481Y5", "Students may not have concurrent enrolment in this course and in any other internship, research, or ROP course."],
  ])("recognizes TRN299Y1 as ROP only during overlap with %s", (code, exclusionsText) => {
    const { blocked, planned } = catalog(
      offering(code, { exclusionsText }, "Y"),
      offering("TRN299Y1", { prerequisitesText: "Application through the Research Opportunity Program (ROP); selection by the instructor." }, "Y"),
      offering("TRN300H1", { prerequisitesText: "Completion of a Research Opportunity Program (ROP) course." }),
    );
    expect(planned(code, "Y", { TRN299Y1: "Y" })).toBe(true);
    expect(planned("TRN299Y1", "Y", { [code]: "Y" })).toBe(true);
    expect(planned(code, "Y", { TRN300H1: "F" })).toBe(false);
    expect(blocked(code, "TRN299Y1")).toBe(false);
  });

  it.each([
    ["LGGA60H3", "All EAS, CHI and LGG Chinese language courses.", true],
    ["LGGA61H3", "All EAS, CHI and LGG Chinese courses except LGGA60H3 or (LGGA01H3).", true],
    ["LGGA64H3", "LGGB60H3, LGGB61H3, and all EAS/CHI 200- and higher-level Chinese language courses.", false],
    ["LGGB60H3", "All EAS and CHI 200- and higher level Chinese language courses.", false],
  ] as const)("checks the East Asian language subsection and level for %s", (code, exclusionsText, introductory) => {
    const chinese = { cmPublicationSections: [{ section: "East Asian Studies", subSections: ["East Asian-Chinese"] }] };
    const { blocked, planned } = catalog(
      offering(code, { exclusionsText }),
      offering("EAS401H1", chinese), offering("EAS100Y1", chinese),
      offering("EAS110Y1", { cmPublicationSections: [{ section: "East Asian Studies", subSections: ["East Asian-Korean"] }] }),
    );
    expect(blocked(code, "EAS401H1")).toBe(true);
    expect(planned("EAS401H1", "F", { [code]: "S" })).toBe(true);
    expect(blocked(code, "EAS100Y1")).toBe(introductory);
    expect(blocked(code, "EAS110Y1", "EAS310Y1", "LGGA01H3", "LGGA60H3")).toBe(false);
  });

  it("checks the sole publication section for HLTA20H3", () => {
    const physiology = { cmPublicationSections: [{ section: "Physiology", subSections: null }] };
    const { blocked } = catalog(
      offering("HLTA20H3", { exclusionsText: "Any course in Physiology across the campuses." }),
      offering("PSL300H1", physiology), offering("PSL301H1", physiology),
      offering("PSL400H1", { cmPublicationSections: [{ section: "Physiology" }, { section: "Biology" }] }),
    );
    expect(blocked("HLTA20H3", "PSL300H1")).toBe(true);
    expect(blocked("HLTA20H3", "PSL301H1")).toBe(true);
    expect(blocked("HLTA20H3", "PSL400H1", "PSL401H1")).toBe(false);
  });
});

describe("higher language exclusions", () => {
  it.each([
    ["FSL205H5", "FSL205Y5 or FSL121Y1 or FSL120H1 or FSL122H1", "FSL220H1", "FSL106H5"],
    ["FSL206H5", "FSL205Y5 or FSL121Y1 or FSL122H1", "FSL220H1", "FSL205H5"],
    ["FSL305H5", "FRE180H5 or FRE181H5 or FSL305Y5 or FSL220H1 or FSL222H1 or FSL22Y1", "FSL320H1", "FSL206H5"],
    ["FSL306H5", "FRE180H5 or FRE181H5 or FSL305Y5 or FSL221Y1 or FSL222H1", "FSL320H1", "FSL305H5"],
  ])("uses each campus's printed level for %s", (code, list, higher, prior) => {
    const { blocked } = catalog(offering(code, { exclusionsText: list + " or higher level FSL course." }));
    expect(blocked(code, prior, higher)).toBe(true);
    expect(blocked(code, prior)).toBe(false);
    expect(blocked(higher, code)).toBe(false);
  });

  it("follows ITA200Y5's language level without including other courses that require ITA250Y1", () => {
    const { blocked } = catalog(
      offering("ITA200Y5", { exclusionsText: "ITA201Y5 or ITA250Y1 or higher language level" }),
      offering("ITA350Y1", { prerequisitesText: "ITA250Y1/ITA251Y1" }),
      offering("ITA363H1", { prerequisitesText: "ITA250Y1/ITA251Y1" }),
    );
    expect(blocked("ITA200Y5", "ITA350Y1")).toBe(true);
    expect(blocked("ITA200Y5", "ITA310H1", "ITA363H1", "ITA450Y1")).toBe(false);
  });

  it("does not infer a general higher-level rule from a lower-level example alone", () => {
    const { blocked } = catalog(offering("FSL305H5", { exclusionsText: "FSL120H1 or higher level FSL course." }));
    expect(blocked("FSL305H5", "FSL120H1")).toBe(true);
    expect(blocked("FSL305H5", "FSL220H1")).toBe(false);
  });

  it("follows ARA212Y5's Arabic series only through documented prerequisites", () => {
    const { blocked } = catalog(
      offering("ARA212Y5", { exclusionsText: "(NMC210Y1 or NML210Y1) or higher, native speakers." }),
      offering("NML310Y1", { prerequisitesText: "NML210Y1 or permission of the instructor." }),
      offering("NML410Y1", { prerequisitesText: "NML310Y1 or permission of instructor." }),
      offering("NML370Y1", { prerequisitesText: "NML270Y1 or permission of instructor based on previous language knowledge." }),
      offering("NMC310Y1", { prerequisitesText: "NMC250Y1" }),
    );
    expect(blocked("ARA212Y5", "NML310Y1")).toBe(true);
    expect(blocked("ARA212Y5", "NML410Y1")).toBe(true);
    expect(blocked("ARA212Y5", "NML370Y1", "NMC310Y1")).toBe(false);
  });
});

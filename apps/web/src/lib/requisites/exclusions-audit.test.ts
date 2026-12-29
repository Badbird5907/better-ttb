import type { Course, SectionCode } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { buildRequisiteGraph, isRuledOut, isRuledOutForSection } from "./graph";

function catalog(entries: Record<string, string>, weights: Record<string, number> = {}) {
  const graph = buildRequisiteGraph(Object.entries(entries).map(([code, exclusionsText]) => ({
    code, sectionCode: "F", maxCredit: weights[code], cmCourseInfo: { exclusionsText },
  } as Course)));
  return {
    notes: (code: string) => graph.nodes.get(code)?.exclusions.flatMap(({ rule }) => rule.type === "text" ? rule.text : []),
    blocked: (code: string, ...taken: string[]) => isRuledOut(graph, code, new Set(taken)),
    planned(code: string, sectionCode: SectionCode, pins: Record<string, SectionCode>, ...taken: string[]) {
      return isRuledOutForSection(graph, { code, sectionCode }, new Set([...taken, ...Object.keys(pins)]), new Map(Object.entries(pins)));
    },
  };
}

describe("group exclusions in either direction", () => {
  it("allows one half after MAT138H1 but blocks completing either pair across terms", () => {
    const { blocked, planned } = catalog({
      MAT138H1: "(MAT148H1, MAT149H1)/ MAT137Y1/ (MATA30H3/MATA31H3, MATA37H3)",
    });
    expect(blocked("MAT148H1", "MAT138H1")).toBe(false);
    expect(blocked("MAT149H1", "MAT138H1", "MAT148H1")).toBe(true);
    expect(blocked("MATA30H3", "MAT138H1", "MATA31H3")).toBe(false);
    expect(blocked("MATA37H3", "MAT138H1", "MATA31H3")).toBe(true);
    expect(planned("MAT148H1", "S", { MAT138H1: "F" })).toBe(false);
    expect(planned("MAT148H1", "F", { MAT149H1: "S" }, "MAT138H1")).toBe(true);
    expect(planned("MAT138H1", "F", { MAT149H1: "S" }, "MAT148H1")).toBe(true);
    expect(planned("MAT149H1", "F", { MAT138H1: "S" })).toBe(false);
  });

  it("checks ECO227Y5's full credit and keeps independent exclusions", () => {
    const { blocked } = catalog({
      ECO227Y5: "(1.0 credit from STA218H5 or STA220H5 or STA221H5 or STA260H5)",
      STA221H5: "ECO227Y5",
    });
    expect(blocked("STA220H5", "ECO227Y5")).toBe(false);
    expect(blocked("STA260H5", "ECO227Y5", "STA220H5")).toBe(true);
    expect(blocked("STA221H5", "ECO227Y5")).toBe(true);
    expect(blocked("STA260H5", "ECO227Y5", "STA218H5", "STA220H5")).toBe(false);
  });
});

describe("exclusion order and overlap", () => {
  it("allows MGEB12H3 before STAC67H3 despite the reciprocal listing", () => {
    const { blocked, planned } = catalog({
      MGEB12H3: "STAB27H3, STAC67H3",
      STAC67H3: "STA302H; [Students who want to complete both STAC67H3 and MGEB12H3, and receive credit for both courses, must successfully complete MGEB12H3 prior to enrolling in STAC67H3; for students who complete MGEB12H3 after successfully completing STAC67H3, MGEB12H3 will be marked as Extra (EXT)]",
    });
    expect(blocked("STAC67H3", "STAB57H3", "MGEB12H3")).toBe(false);
    expect(blocked("MGEB12H3", "STAC67H3")).toBe(true);
    expect(blocked("STAC67H3", "MGEB12H3", "STA302H1")).toBe(true);
    expect(planned("STAC67H3", "S", { MGEB12H3: "F" })).toBe(false);
    expect(planned("MGEB12H3", "F", { STAC67H3: "S" })).toBe(false);
    expect(planned("STAC67H3", "F", { MGEB12H3: "S" })).toBe(true);
    expect(planned("STAC67H3", "S", { MGEB12H3: "S" })).toBe(true);
  });

  it("applies ‘these courses’ to the preceding MATA02H3 list", () => {
    const { blocked, planned } = catalog({
      MATA02H3: "MATA29H3, MATA30H3, MATA31H3, (MATA32H3), MATA34H3 (or equivalent). These courses cannot be taken previously or concurrently with MATA02H3.",
    });
    for (const code of ["MATA29H3", "MATA30H3", "MATA31H3", "MATA32H3", "MATA34H3"]) {
      expect(blocked(code, "MATA02H3")).toBe(false);
      expect(blocked("MATA02H3", code)).toBe(true);
      expect(planned(code, "S", { MATA02H3: "F" })).toBe(false);
      expect(planned(code, "S", { MATA02H3: "S" })).toBe(true);
    }
  });

  it.each([
    ["POL499Y1", "POL495Y1/POL496H1/POL497H1 (taken in the same session)", "POL496H1"],
    ["FSL322H1", "May not be taken concurrently with FSL312H1, FSL313H1, FSL314H1, FSL315H1.", "FSL312H1"],
    ["POL499Y5", "students are not allowed to take POL499Y5 and POL499H5 concurrently", "POL499H5"],
  ])("checks %s's overlap in either direction only for known terms", (host, text, other) => {
    const { blocked, planned } = catalog({ [host]: text });
    expect(blocked(host, other)).toBe(false);
    expect(blocked(other, host)).toBe(false);
    expect(planned(host, "S", { [other]: "F" })).toBe(false);
    expect(planned(host, "Y", { [other]: "F" })).toBe(true);
    expect(planned(host, "Y", { [other]: "S" })).toBe(true);
    expect(planned(other, "S", { [host]: "S" })).toBe(true);
  });
});

describe("printed course codes", () => {
  it("resolves EESC22H3's JGA305 only with a unique offering", () => {
    const entries = { EESC22H3: "(EESB21H3), JGA305", JGA305H1: "" };
    const { blocked } = catalog(entries);
    expect(blocked("EESC22H3", "JGA305H1")).toBe(true);
    expect(blocked("EESC22H3", "JGA305H5")).toBe(false);
    expect(blocked("EESC22H3", "EESB21H3")).toBe(true);
    expect(catalog({ ...entries, JGA305H5: "" }).blocked("EESC22H3", "JGA305H1")).toBe(false);
  });

  it.each([
    ["EESD03H3", "EES1120H3", "EES1120H"],
    ["EESD21H3", "EES1132H", "EES1132H3"],
    ["EESD31H3", "EES1131H", "EES1131H3"],
    ["PHC401H1", "JFK1122H", "JFK1122H1"],
    ["PHC431H1", "JFK1120H", "JFK1120H1"],
    ["PHC470H1", "PHM1124H", "PHM1124H1"],
  ])("requires an exact four-digit transcript entry for %s", (host, printed, different) => {
    const { blocked } = catalog({ [host]: printed });
    expect(blocked(host, printed)).toBe(true);
    expect(blocked(host, different)).toBe(false);
    expect(catalog({ [host]: printed + " (when offered as a joint course)" }).blocked(host, printed)).toBe(false);
  });
});

describe("printed counts, levels and credits", () => {
  it("counts two distinct geography courses for GGR207H5 or GGR124H1 alone", () => {
    const { blocked } = catalog({
      GGR207H5: "GGR124H1 or a combination of any two of:GGRA03H3 or GGRB05H3 or GGRC10H3",
    });
    const codes = ["GGRA03H3", "GGRB05H3", "GGRC10H3"];
    expect(blocked("GGR207H5", "GGR124H1")).toBe(true);
    for (const code of codes) {
      expect(blocked("GGR207H5", code, code)).toBe(false);
      expect(blocked("GGR207H5", ...codes.filter((other) => other !== code))).toBe(true);
      expect(blocked(code, "GGR207H5")).toBe(false);
    }
    expect(blocked("GGRC10H3", "GGR207H5", "GGRA03H3")).toBe(true);
  });

  it("reads both sets of STAD29H3 levels and every exception", () => {
    const { blocked, planned } = catalog({
      STAD29H3: "All C-level/300-level and D-level/400-level STA courses or equivalents except STAC32H3, STAC53H3, STAC51H3 and STA322H.",
    });
    for (const code of ["STAC67H3", "STAD57H3", "STA302H1", "STA437H5"]) {
      expect(blocked("STAD29H3", code)).toBe(true);
      expect(planned(code, "F", { STAD29H3: "F" })).toBe(true);
    }
    for (const code of ["STAC32H3", "STAC53H3", "STAC51H3", "STA322H1", "STA322H5", "STAB57H3", "MAT301H1"]) {
      expect(blocked("STAD29H3", code)).toBe(false);
      expect(planned(code, "F", { STAD29H3: "F" })).toBe(false);
    }
  });

  it("adds published ENG credits for ENG101H5 and applies PHL201H1's strict threshold", () => {
    const { blocked, planned } = catalog({
      ENG101H5: "1.5 ENG credits or greater",
      PHL201H1: "PHL100Y1, PHL101Y1, or more than 1.0 PHL course",
      ENG202H5: "",
    }, { ENG202H5: 0 });
    const eng = ["ENG110H5", "ENG121H5"];
    const phl = ["PHL245H1", "PHL232H1"];
    expect(blocked("ENG101H5", ...eng, "ENG202H5", "ENG122H1", "ENG1122H5")).toBe(false);
    expect(blocked("ENG101H5", ...eng, "ENG122H5")).toBe(true);
    expect(blocked("PHL201H1", ...phl)).toBe(false);
    expect(blocked("PHL201H1", ...phl, "PHL240H1")).toBe(true);
    expect(blocked("PHL201H1", "PHL100Y1")).toBe(true);
    expect(planned("ENG122H5", "F", { ENG101H5: "S" })).toBe(false);
    expect(planned("ENG122H5", "F", { ENG101H5: "S" }, ...eng)).toBe(true);
  });

  it.each([
    ["FSL205H5", "FSL205Y5 or FSL121Y1 or FSL120H1 or FSL122H1"],
    ["FSL206H5", "FSL205Y5 or FSL121Y1 or FSL122H1"],
    ["FSL305H5", "FRE180H5 or FRE181H5 or FSL305Y5 or FSL220H1 or FSL222H1 or FSL22Y1"],
    ["FSL306H5", "FRE180H5 or FRE181H5 or FSL305Y5 or FSL221Y1 or FSL222H1"],
  ])("limits higher courses for %s to the printed prefix and numbering system", (host, list) => {
    const { blocked } = catalog({ [host]: list + " or higher level FSL course, all high school grade levels in French Immersion." });
    expect(blocked(host, "FSL442H1")).toBe(true);
    expect(blocked(host, "FSL405H5")).toBe(true);
    expect(blocked(host, "FSL105H5", "FSLD01H3", "FRE442H1", "FSL1442H1")).toBe(false);
    expect(blocked("FSL405H5", host)).toBe(false);
  });
});

describe("independent study and project restrictions", () => {
  it("counts only courses sharing SOC494H5's independent studies cap, including the proposed half", () => {
    const text = "Students may take a maximum of 1.0 credits of SOC independent studies.";
    const { blocked, planned } = catalog({
      SOC491H5: text, SOC493H5: text, SOC494H5: text, SOC491H1: text, SOC490H5: "",
    });
    expect(blocked("SOC494H5", "SOC491H5", "SOC491H1", "SOC490H5")).toBe(false);
    expect(blocked("SOC494H5", "SOC491H5", "SOC493H5")).toBe(true);
    expect(planned("SOC494H5", "S", { SOC491H5: "F", SOC493H5: "F" })).toBe(true);
    expect(planned("SOC491H5", "F", { SOC494H5: "S" }, "SOC493H5")).toBe(true);
  });

  it("checks BIO400Y5 and BIO481Y5's printed ROP prefix only during overlap", () => {
    const { planned, blocked } = catalog({
      BIO400Y5: "Students may not have concurrent enrolment in any other internship, research, or ROP course.",
      BIO481Y5: "Students may not have concurrent enrolment in this course and in any other internship, research, or ROP course.",
      FSC481Y5: "Students may not have concurrent enrolment in any other internship, research, or ROP course, except for special circumstances in which approval has been given by Institute Director.",
    });
    expect(planned("BIO400Y5", "Y", { ROP299H1: "S" })).toBe(true);
    expect(planned("ROP299Y1", "Y", { BIO481Y5: "Y" })).toBe(true);
    expect(blocked("BIO400Y5", "ROP299Y1")).toBe(false);
    expect(planned("FSC481Y5", "Y", { ROP299Y1: "Y" })).toBe(false);
    expect(planned("BIO400Y5", "Y", { BIO481Y5: "Y" })).toBe(false);
  });
});

describe("categories that need more than a code", () => {
  it("checks LGGA61H3's Chinese prefix without ruling out other EAS languages or the exception", () => {
    const { blocked, notes } = catalog({
      LGGA61H3: "All EAS, CHI and LGG Chinese courses except LGGA60H3 or (LGGA01H3).",
      LGGA64H3: "EAS101Y1, CHI101H5. LGGB60H3, LGGB61H3, and all EAS/CHI 200- and higher-level Chinese language courses.",
      LGGB60H3: "All EAS and CHI 200- and higher level Chinese language courses; all B- and higher level LGG Chinese language courses.",
      HLTA20H3: "Any course in Physiology across the campuses.",
    });
    expect(blocked("LGGA61H3", "CHI403H5")).toBe(true);
    expect(blocked("LGGA61H3", "EAS110Y1", "LGGA60H3", "LGGA01H3")).toBe(false);
    expect(blocked("LGGA64H3", "LGGB60H3")).toBe(true);
    expect(blocked("LGGB60H3", "CHI311H5", "EAS310Y1")).toBe(false);
    expect(notes("LGGB60H3")).toContain("All EAS and CHI 200- and higher level Chinese language courses");
    expect(notes("HLTA20H3")).toContain("Any course in Physiology across the campuses");
  });

  it("keeps language, internship, project and thesis wording alongside the printed examples", () => {
    const { blocked, planned, notes } = catalog({
      ARA212Y5: "(NMC210Y1 or NML210Y1) or higher, native speakers.",
      ITA200Y5: "ITA201Y5 or ITA250Y1 or higher language level",
      POL405Y5: "Other department's internship courses, including HIS498Y5 or ECO400Y5 or SOC480Y5 or JEG401Y5",
      VIC493H1: "POL499Y1, RLG404H1/RLG405H1, UNI460H1, thesis seminars in other programs",
      HMB496Y1: "Students are not permitted to do a HMB research project concurrently with another research project",
    });
    expect(blocked("ARA212Y5", "NML210Y1")).toBe(true);
    expect(notes("ARA212Y5")).toContain("or higher, native speakers");
    expect(blocked("ITA200Y5", "ITA250Y1")).toBe(true);
    expect(notes("ITA200Y5")).toContain("or higher language level");
    expect(blocked("POL405Y5", "HIS498Y5")).toBe(true);
    expect(blocked("POL405Y5", "BIO400Y5", "FSC481Y5")).toBe(false);
    expect(notes("POL405Y5")).toContain("Other department's internship courses, including");
    expect(blocked("VIC493H1", "POL499Y1")).toBe(true);
    expect(blocked("VIC493H1", "HIS476H1")).toBe(false);
    expect(notes("VIC493H1")).toContain("thesis seminars in other programs");
    expect(planned("HMB496Y1", "Y", { BCH374Y1: "Y" })).toBe(false);
    expect(notes("HMB496Y1")?.[0]).toContain("concurrently with another research project");
  });
});

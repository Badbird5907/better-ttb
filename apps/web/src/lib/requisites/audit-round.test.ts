import type { Course } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import type { RequisiteContext } from "./ast";
import { buildRequisiteGraph, creditWeights } from "./graph";
import { parseRequisite } from "./parse";
import { evaluateReq } from "./satisfies";

function transcript(codes: string) {
  return Object.fromEntries(codes.split(" ").filter(Boolean).map((item) => {
    const [code, mark] = item.split(":");
    return [code, mark ? Number(mark) : null];
  }));
}

function check(courseCode: string, text: string, extra: RequisiteContext = {}) {
  const { root } = parseRequisite(text, { courseCode, ...extra });
  return (codes = "") => evaluateReq(root, transcript(codes));
}

describe("the campus of a credit requirement", () => {
  it.each([
    ["CSC300H1", "0.5 credit in CSC", "CSC108H5", "CSC108H1"],
    ["FAH415H1", "1.0 FAH credit at the 300 level", "FAH310H5 FAH343H5", "FAH303H1 FAH305H1"],
    ["POL307H1", "1.0 POL 200-level credit", "POL200Y5", "POL200Y1"],
    ["LIN310H5", "0.5 credit from any 200-level LIN/JAL/JLP course", "LIN200H1", "LIN232H5"],
    ["LINB98H3", "0.5 credit at the B-level in LIN or PLI courses", "LIN200H1", "LINB18H3"],
    ["BIOC70H3", "any B-level BIO course", "BIO220H1", "BIOB50H3"],
    ["PHYD26H3", "1.0 credit at the C-level in PHY or AST courses", "PHY350H1 PHY354H1", "PHYC11H3 PHYC54H3"],
  ])("%s checks a possible transfer only when needed", (host, raw, away, local) => {
    const status = check(host, raw);
    expect(status(away)).toBe("unknown");
    expect(status(away + " " + local)).toBe("met");
    expect(status("ENG140Y1")).toBe("unmet");
  });

  it("uses the printed campus or letter level without a host and counts named courses and totals everywhere", () => {
    const raw = "POL200Y5 and 2.0 credits including 1.0 credit in CSC";
    const done = transcript("POL200Y5 CSC108H1 CSC148H1");
    expect(evaluateReq(parseRequisite(raw).root, done)).toBe("unknown");
    expect(evaluateReq(parseRequisite(raw, { courseCode: "POL307H1" }).root, done)).toBe("met");
    expect(evaluateReq(parseRequisite("0.5 credit at the A-level").root, done)).toBe("unknown");
    expect(evaluateReq(parseRequisite("0.5 credit in CSC").root, done)).toBe("met");
  });
});

const full = (n: number) => Array.from({ length: n }, (_, i) => `ZZZ${101 + i}Y1`).join(" ");

describe("course alternatives", () => {
  it.each([
    ["CSC491H1", "CSC454H1/ CSC2527H", "CSC2527H", "CSC2527H1"],
    ["MIE542H1", "MIE240H1/MIE1401H1 or permission from the instructor.", "MIE1401H1", "MIE1401H"],
    ["MGOC10H3", "MGEB12H3 or MAF2001H or CDPD00", "MAF2001H", "MAF2001H3"],
  ])("%s accepts the exact graduate identifier", (host, raw, exact, other) => {
    expect(check(host, raw)(exact)).toBe("met");
    expect(check(host, raw)(other)).not.toBe("met");
  });

  it.each([
    ["APS360H1", "APS163/MAT187H1/ESC195H1", "APS163H1"],
    ["FAH392H5", "FAH287 or FAH288H5 or FAH289H5", "FAH287H5"],
    ["MGOC10H3", "MGEB12H3 or MAF2001H or CDPD00", "CDPD00H3"],
    ["SOCC32H3", "IDSA01 and an additional 8.0 credits", "IDSA01H3"],
  ])("%s only resolves unique catalogue abbreviations", (host, raw, code) => {
    const done = code + " " + full(8);
    expect(check(host, raw, { catalogue: new Set([code]) })(done)).toBe("met");
    expect(check(host, raw, { catalogue: new Set([code, code.replace(/H(\d)$/, "Y$1")]) })(done)).toBe("unknown");
    expect(check(host, raw, { catalogue: new Set() })(done)).toBe("unknown");
  });

  it("PSY440H5 takes two different courses from nested selections", () => {
    const status = check("PSY440H5", "one of (PSY340H5 or PSY341H5) and one of (PSY320H5 or PSY340H5 or PSY341H5)");
    expect(status("PSY340H5")).toBe("unmet");
    expect(status("PSY340H5 PSY341H5")).toBe("met");
    expect(status("PSY320H5 PSY341H5")).toBe("met");
    expect(check("PSY440H5", "PSY340H5 and (PSY340H5 or PSY341H5)")("PSY340H5")).toBe("met");
  });

  it("HMB406H1 allows an additional half within the 14-credit total", () => {
    const status = check("HMB406H1",
      "14.0 credits including 0.5 HMB/CJH credit at the 300-level, and 0.5 additional credit from HMB306H1, PHL281H1");
    expect(status(full(13) + " HMB300H1 PHL281H1")).toBe("met");
    expect(status(full(13) + " HMB306H1 PHL100H1")).not.toBe("met");
  });

  it.each([
    ["STA442H1", "STA303H1; CSC108H1/CSC110Y1", "At least an additional 1.0 credit in STA courses at the 300 or 400 level",
      "STA303H1 CSC108H1 STA302H1", "STA304H1"],
    ["FLMD93H3", "1.0 credit at C-level in ENG or FLM courses", "Additional 0.5 credit at the B- or C-level in FLM courses",
      "FLMC55H3 FLMC56H3", "FLMB71H3"],
    ["NROD60H3", "BIOC44H3 or NROC61H3", "An additional 0.5 credit from the following: [BIOC44H3 or NROC61H3]",
      "BIOC44H3", "NROC61H3"],
  ])("%s compares additional credits with the published prerequisite", (host, prior, raw, short, extra) => {
    const kind = host === "NROD60H3" ? "coreq" : "recprep";
    const status = check(host, raw, { kind, prerequisitesText: prior });
    expect(status(short + " " + extra)).toBe("met");
    expect(status(short)).not.toBe("met");
    expect(check(host, raw, { kind })(short + " " + extra)).toBe("unknown");
  });
});

describe("marks on a credit amount", () => {
  it.each([
    ["HIS498H1", "Minimum 80% over 3.0 HIS credits at the 200-level or above", "HIS208Y1:70 HIS220Y1:90 HIS250Y1", 80],
    ["CRI205H1", "2.0 credits from ECO/HIS/PHL/POL/PSY/SOC with a combined average of at least 70%", "PHL100Y1:60 HIS103Y1", 80],
    ["IRE395H1", "at least 68% in 0.5 credit in IRE at the 300+ level", "IRE339H1", 68],
    ["WRI390H5", "8.0 credits including 1.5 WRI credits with a mark of 77% or higher in each",
      full(7) + " WRI173H5:90 WRI227H5:85 WRI225H5", 77],
    ["CLT451Y1", "2.0 CLT credits with a B+ average", "CLT141Y1:74 CLT242Y1", 80],
  ] as const)("%s checks the right threshold", (host, raw, codes, mark) => {
    const status = check(host, raw);
    expect(status(codes + ":" + mark)).toBe("met");
    expect(status(codes + ":" + (mark - 1))).toBe("unmet");
    expect(status(codes)).toBe("unknown");
  });

  it("MST435H1 checks the included courses and leaves a mixed B+ grade for review", () => {
    const status = check("MST435H1", "10.0 credits including at least 2.0 MST credits with at least a B+ grade");
    const done = full(8) + " MST201H1:90 MST202H1:90 MST210H1:90 MST212H1:70";
    expect(status(done)).toBe("unknown");
    expect(status(done.replace("70", "90"))).toBe("met");
    expect(status(done.replaceAll("90", "55"))).toBe("unmet");
    expect(status(done.replace("70", "90").replace("212H1", "212H5"))).toBe("unknown");
  });
});

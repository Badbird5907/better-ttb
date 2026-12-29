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

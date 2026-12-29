import { describe, expect, it } from "vitest";

import { collectCourseCodes } from "./ast";
import { parseRequisite } from "./parse";
import { evaluateReq } from "./satisfies";

// Texts are quoted from the 2026-27 calendars, with the course they belong to.

const status = (raw: string, done: string) =>
  evaluateReq(
    parseRequisite(raw).root,
    Object.fromEntries(done.split(" ").filter(Boolean).map((code) => [code, null])),
  );

describe("prerequisites written without a campus digit", () => {
  it.each([
    ["MATB24H3", "MATA22H3 or MAT240H", ["MAT240H1", "MAT240H5"]],
    ["BIOC34H3", "BIOB34H3 or NROB60H3 or BIO271H", ["BIO271H1", "BIO271H5"]],
    ["MATC01H3", "[MATA36H3 or MATA37H3] and [MATB24H3 or MAT224H]", ["MATA37H3 MAT224H1", "MATA37H3 MAT224H5"]],
    [
      "MATB41H3",
      "[MATA22H3 or MATA23H3 or MAT223H] and [[MATA36H3 or MATA37H3] or [MAT137H5 and MAT139H5] or [MAT157H5 and MAT159H5]]",
      ["MAT223H1 MATA37H3", "MAT223H5 MAT137H5 MAT139H5"],
    ],
  ])("accepts the course at either other campus for %s", (_course, raw, enough) => {
    for (const done of enough) expect(status(raw, done)).toBe("met");
    expect(status(raw, "")).toBe("unmet");
  });

  it("takes the campus of the courses beside it when they agree", () => {
    const psychology = "PSY320H5 or PSY321H5 or PSY324H5 or PSY325H or PSY327H5"; // PSY424H5
    expect(status(psychology, "PSY325H5")).toBe("met");
    expect(status(psychology, "PSY325H1")).toBe("unmet");

    const physiology = "BIO230H1/(BIO240H1, BIO241H1)/BIO255H1, BCH210H1/BCH242Y1, PSL300H1, PSL301H"; // PSL372H1
    expect(status(physiology, "BIO230H1 BCH210H1 PSL300H1 PSL301H1")).toBe("met");
    expect(status(physiology, "BIO230H1 BCH210H1 PSL300H1")).toBe("unmet");
  });

  it("does not guess without a full code beside it, or inside a sentence", () => {
    expect(collectCourseCodes(parseRequisite("ANT100Y or ANT101H").root)).toEqual([]);
    const advice = "MAT136H1/ MAT149H1/ MAT137Y1/ MAT159H1/ MAT157Y recommended"; // PHY132H1
    expect(parseRequisite(advice, { kind: "coreq" }).courseCodes).not.toContain("MAT157Y1");
  });
});

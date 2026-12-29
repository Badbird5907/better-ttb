import { describe, expect, it } from "vitest";
import { evaluateProgram, parseCompletionRequirements, type DegreeProgram } from "../src";

function progress(text: string, codes: string, key = "0.0") {
  const completion = parseCompletionRequirements(`<p>(9.0 credits)</p><ol><li>${text}</li></ol>`);
  const completed = Object.fromEntries(codes.split(" ").map((code) => [code, null]));
  return evaluateProgram({ id: "ASMAJ0000", completion } as DegreeProgram, completed, new Set()).clauses[key]!;
}

describe("explicit campus restrictions", () => {
  it.each([
    ["ERMAJ1944", "2.0 credits from UTM PHY or JCP courses at the 300 or 400-level", "PHY324H5 PHY325H5 JCP333H5 PHY343H5"],
    ["ERSPE1118", "1.0 credit from UTM CHM/BIO courses at the 400 level.", "CHM412H5 BIO403H5"],
    ["ERSPE0482", "1.0 additional BIO credit taken at U of T Mississauga campus", "BIO403H5 BIO405H5"],
    ["ASMAJ0151 (2021-22)", "1.0 RLG credit at the 100-level chosen from courses offered at the St. George campus", "RLG101H1 RLG102H1"],
  ])("checks the campus on every subject in %s", (_, text, codes) => {
    expect(progress(text, codes).status).toBe("met");
    expect(progress(text, codes.replace(/H[15]/g, "H3")).earnedCredits).toBe(0);
    expect(progress(text, codes.replace(/H[15]/g, codes.endsWith("5") ? "H1" : "H5")).earnedCredits).toBe(0);
  });

  it("keeps both level minimums inside the UTM amount in ERSPE2364", () => {
    const text = "5.5 additional UTM BIO or JCB credits. At least 5.0 of these credits must be at the 300 level or above, of which at least 1.0 must be at the 400 level";
    const upper = "BIO301H5 BIO302H5 BIO303H5 BIO304H5 BIO305H5 BIO306H5 BIO307H5 BIO308H5";
    const valid = `${upper} BIO201H5 BIO403H5 BIO405H5`;
    expect(progress(text, valid)).toMatchObject({ status: "met", earnedCredits: 5.5, requiredCredits: 5.5 });
    for (const other of ["BIO301H5", "BIO405H5"]) {
      expect(progress(text, valid.replace(other, "BIO202H5")).status).not.toBe("met");
    }
    expect(progress(text, valid.replaceAll("H5", "H1")).earnedCredits).toBe(0);
  });
});

describe("subject labels and lists", () => {
  it("reads the repeated subject once in ASSPE2737 (2020-21)", () => {
    const text = "1.5 FCE from BCH370H1/ CSB428H1/BCH400-level BCH courses. Excludes BCH472Y1, BCH473Y1, BCH478H1, BCH479H1";
    expect(progress(text, "BCH210H1 BCH242Y1 BCH473Y1 BCH478H1").earnedCredits).toBe(0);
    expect(progress(text, "BCH422H1 BCH425H1 BCH426H1").status).toBe("met");
    expect(progress(text, "BCH370H1 CSB428H1 BCH426H1").status).toBe("met");
  });

  it("limits ASMAJ1300 (2020-21) to the designated SMC courses", () => {
    const text = "1.5 FCE SMC courses as designated by the program: SMC155H1/ SMC165H1/ SMC188H1/ SMC188Y/ SMC189H1/ SMC203Y1";
    expect(progress(text, "SMC135H1 SMC192H1 SMC197H1").earnedCredits).toBe(0);
    expect(progress(text, "SMC155H1 SMC165H1 SMC189H1")).toMatchObject({ status: "met", requiredCredits: 1.5 });
  });

  it("requires each core selection once in ASMAJ1228", () => {
    const text = "2.0 credits comprised of the following core PCJ courses, all of which are required: PCJ200H1 , PCJ210H1 , PCJ350H1 / PCJ261H1 , PCJ362H1 .";
    expect(progress(text, "PCJ200H1 PCJ210H1 PCJ261H1 PCJ362H1")).toMatchObject({ status: "met", requiredCredits: 2 });
    expect(progress(text, "PCJ200H1 PCJ210H1 PCJ261H1 PCJ350H1").status).not.toBe("met");
  });

  it("uses the stated prefix and both levels in ASSPE1228", () => {
    const text = "2.5 additional credits in Peace, Conflict and Justice courses (i.e. PCJ prefix classes) at the 300 or 400 level, including at least 1.0 at the 400 level.";
    const four = "PCJ310H1 PCJ350H1 PCJ362H1 PCJ410H1";
    expect(progress(text, four + " PCJ499H1").status).toBe("met");
    for (const other of ["PCJ399H1", "PCJ261H1", "POL499H1"]) {
      expect(progress(text, four + " " + other).status).not.toBe("met");
    }
  });
});

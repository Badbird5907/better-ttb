import { describe, expect, it } from "vitest";

import { extractCourseCodes, parseRequisite } from "./parse";
import { evaluateReq } from "./satisfies";

/** Status of a prerequisite text for a student with these courses. */
const status = (html: string, ...codes: string[]) =>
  evaluateReq(parseRequisite(html).root, Object.fromEntries(codes.map((code) => [code, null])));

describe("codes and numbers split by styling", () => {
  it("joins a code whose digits are styled apart (RLG300H1, MGT480H5)", () => {
    const html = "<p><span><span>RLG200H</span><span>1</span></span></p>";
    expect(parseRequisite(html)).toMatchObject({ confidence: "full", courseCodes: ["RLG200H1"] });
    expect(status(html, "RLG200H1")).toBe("met");
    expect(status(html, "RLG100H1")).toBe("unmet");
    expect(extractCourseCodes("<span>MGT</span><span>3</span><span>0</span><span>0H5 and 0.5 credit</span>"))
      .toEqual(["MGT300H5"]);
  });

  it("joins a retired code in an exclusion list (SOCA05H3)", () => {
    expect(extractCourseCodes("<p>(SOCA02H3), (<span>SOCA03</span><span>Y</span><span>3)</span></p>"))
      .toEqual(["SOCA02H3", "SOCA03Y3"]);
  });

  it("joins split credit amounts and words (MGT363H5, PHYD02Y3, HIS357H1)", () => {
    expect(status("<span>9</span><span>.0 credits</span>", "CSC108H1")).toBe("unmet");
    expect(status("<span>0</span><span>.</span><span>5</span><span> credits</span>", "CSC108H1")).toBe("met");
    expect(parseRequisite("9.0 credits<span> in</span><span>cluding</span> 1.0 HIS credit").root)
      .toEqual({ type: "credits", raw: "9.0 credits including 1.0 HIS credit" });
  });

  it("keeps separate words and linked codes apart", () => {
    expect(parseRequisite("<p><em>CSC108H1</em> <strong>and</strong> <u>CSC165H1</u></p>").root)
      .toMatchObject({ type: "and", children: [{ code: "CSC108H1" }, { code: "CSC165H1" }] });
    expect(extractCourseCodes("<a href='/course/CSC108H1'>CSC108H1</a><a href='/course/CSC148H1'>CSC148H1</a>"))
      .toEqual(["CSC108H1", "CSC148H1"]);
  });
});

describe("codes printed without a campus digit", () => {
  it("accepts either other campus beside UTSC options (MATB24H3)", () => {
    const text = "MATA22H3 or MAT240H";
    for (const code of ["MATA22H3", "MAT240H1", "MAT240H5"]) expect(status(text, code)).toBe("met");
    expect(status(text, "MATA37H3")).toBe("unmet");
    expect(parseRequisite(text).courseCodes).toEqual(["MATA22H3", "MAT240H1", "MAT240H5"]);
  });

  it("keeps the options on both sides of a shortened code in one list (PSY424H5)", () => {
    const text = "PSY320H5 or PSY324H5 or PSY325H or PSY327H5 or PSY331H5";
    for (const code of ["PSY320H5", "PSY325H5", "PSY331H5"]) expect(status(text, code)).toBe("met");
    expect(status(text, "PSY325H1")).toBe("unmet");
  });

  it("keeps the other rules of a bracketed list (MATB41H3)", () => {
    const text = "[MATA22H3 or MATA23H3 or MAT223H] and [MATA36H3 or MATA37H3]";
    expect(status(text, "MAT223H1", "MATA37H3")).toBe("met");
    expect(status(text, "MATA22H3", "MATA37H3")).toBe("met");
    expect(status(text, "MAT223H1")).toBe("unmet");
  });

  it("does not add a course named in a sentence (ECE361H1)", () => {
    const { root } = parseRequisite("ECE302H1. (Take ECE302H1 in the same term as ECE361H, or in a term before it.)");
    expect(JSON.stringify(root)).not.toContain("ECE361H1");
  });
});

describe("codes that match no course", () => {
  it("are one unknown option, so the options beside them still count (MGOC10H3)", () => {
    const text = "MGEB02H3 and [MGEB12H3 or MAF2001H or CDPD00] and [MGTA38H3 or (MGTA36H3)]";
    expect(status(text, "MGEB02H3", "MGEB12H3", "MGTA38H3")).toBe("met");
    expect(status(text, "MGEB02H3", "MGTA38H3")).toBe("unknown");
    expect(status(text, "MGEB12H3", "MGTA38H3")).toBe("unmet");
  });

  it("can come first in the list (FAH394H5)", () => {
    const text = "FAH101H5 and (FAH287 or FAH288H5 or FAH289H5)";
    expect(status(text, "FAH101H5", "FAH289H5")).toBe("met");
    expect(status(text, "FAH101H5")).toBe("unknown");
    expect(status(text, "FAH289H5")).toBe("unmet");
  });

  it("stay part of the sentence they belong to (CIV544H1, SOCC32H3)", () => {
    expect(parseRequisite("CIV312 or equivalent, CIV313 or equivalent").root).toEqual({
      type: "and",
      children: [
        { type: "text", text: "CIV312 or equivalent" },
        { type: "text", text: "CIV313 or equivalent" },
      ],
    });
    expect(parseRequisite("IDSA01 and an additional 8.0 credits").root)
      .toMatchObject({ children: [{ type: "text", text: "IDSA01" }, { type: "credits", raw: "an additional 8.0 credits" }] });
  });
});

describe("a range of course codes (FRED90Y3)", () => {
  const text = "One B-level course in the group FREB01H3-FREB84H3, except FREB17H3 and FREB18H3.";

  it("is met by any one course inside it", () => {
    expect(parseRequisite(text).confidence).toBe("full");
    expect(status(text, "FREB01H3")).toBe("met");
    expect(status(text, "FREB50H3")).toBe("met");
  });

  it("is not met by an exception or a course outside it", () => {
    expect(status(text, "FREB17H3", "FREB18H3")).toBe("unmet");
    expect(status(text, "FREC01H3", "FREB85H3", "ANTB50H3")).toBe("unmet");
  });
});

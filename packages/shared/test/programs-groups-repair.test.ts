import { describe, expect, it } from "vitest";

import { evaluateProgram, parseCompletionRequirements } from "../src";
import type { DegreeProgram } from "../src";

function page(...rows: string[]) {
  return parseCompletionRequirements("<p>(9.0 credits)</p>" + rows.map((row) => `<p>${row}</p>`).join(""));
}

function progress(completion: ReturnType<typeof page>, codes: string, weight: number | null = null) {
  const completed = Object.fromEntries(codes.split(" ").map((code) => [code, weight]));
  return evaluateProgram({ id: "ASMAJ0000", completion } as DegreeProgram, completed, new Set()).clauses;
}

function first(completion: ReturnType<typeof page>, codes: string) {
  return progress(completion, codes)["0.0"]!;
}

describe("conditions attached to individual options", () => {
  it("requires one language even when the appendix uses one subject for several languages (ASMAJ0235)", () => {
    const completion = page(
      "1. 1.0 additional credit from Group A or B, OR 1.0 credit at any level of an Asian language (see Accepted Language Courses below)",
      "Group A: Social Science AFR389H1 , CAS200H1 , CAS201H1 , CAS202H1",
      "Group B: Humanities BPM214H1 , CAS310H1 , CAS320H1 , CAS350H1",
      "Accepted Language Courses EAS100Y1 , EAS201H1 , EAS212H1 , HIN211H5 , HIN212H5",
    );
    expect(first(completion, "EAS201H1 EAS212H1").status).toBe("unknown");
    expect(first(completion, "EAS100Y1").status).toBe("met");
    expect(first(completion, "CAS200H1 BPM214H1").status).toBe("met");
  });

  it("counts the mandatory pair and a separate zero-credit placement (SCSPE2431J)", () => {
    const completion = page(
      "Students must complete: COPC71H3 – Management Co-op Work Term 1 COPC80H3 – International Co-op Work Term",
      "In addition, students must complete at least one of the following co-op work term courses: COPC72H3 – Management Co-op Work Term 2 COPC73H3 – Management Co-op Work Term 3 COPC80H3 – International Co-op Work Term (in addition to the required international co-op work term listed above)",
    );
    const pair = progress(completion, "COPC71H3 COPC80H3", 0);
    expect(pair["0.0"]!.status).toBe("met");
    expect(pair["0.1"]!.status).toBe("unmet");
    const all = progress(completion, "COPC71H3 COPC80H3 COPC72H3", 0);
    expect([all["0.0"]!.status, all["0.1"]!.status]).toEqual(["met", "met"]);
  });

  it.each([
    ["ASMAJ1469", "1.0 credit from: AFR353H1 / CAS310H1 / RLG309H1 or with permission of the Director: HIS304H1 / HIS389Y1",
      "HIS389Y1", "AFR353H1 CAS310H1"],
    ["ASSPE2290", "1.0 credit from MAT327H1 , CSC207H1 , or any remaining 300+ level STA courses not used toward other program requirements - STA304H1 , STA305H1 , STA497H1 ( STA399H1 and STA399Y1 may be considered on a case by case basis with the approval of the Associate Chair, Undergraduate Studies (Statistics)).",
      "STA399Y1", "STA304H1 STA305H1"],
    ["ASMAJ1305A", "0.5 credit from Fourth-year Geographic Data Science Elective: GGR415H1 , STA465H1 Note: 0.5 credit from GGR493Y1 can be used to meet this requirement, based on suitability of the placement for this program and approval by the department. 0.5 credit from GGR499H1 can be used to meet this requirement, based on suitability of the research topic for this program and approval by department.",
      "GGR499H1", "GGR415H1"],
    ["ASMAJ1626", "1.0 credit from POL219H1 , POL324H1 , POL387H1 , or any POL course with European content approved by the Program Coordinator.",
      "POL101H1 POL106H1", "POL219H1 POL324H1"],
  ])("keeps conditional options out of unrestricted courses in %s", (_id, rule, approval, free) => {
    const completion = page(rule);
    expect(first(completion, approval).status).not.toBe("met");
    expect(first(completion, free).status).toBe("met");
  });

  it("keeps the running total manual without charging it again (ASMIN1001)", () => {
    const completion = page("1. Additional philosophy courses to a total of 4.0 credits");
    expect(first(completion, "PHL281H1")).toMatchObject({ status: "unknown", requiredCredits: null });
  });
});

describe("course counts printed beside credits", () => {
  it("preserves the count after expanding a capped list with a level minimum (ASMIN1667)", () => {
    const completion = page(
      "Applications : Any 6 courses (3.0 credits) from Group E, including at least 1.0 credit at the 300/400-level. One course (0.5 credit) can be from Group F. Up to 1.0 credit can be used from GGR493Y1 , based on suitability of placement for this program, and approved by department.",
      "Group E: GGR217H1 , GGR221H1 , GGR225H1 , GGR251H1 , GGR252H1 , GGR320H1 , GGR323H1 , GGR491Y1",
      "Group F: GGR315H1 , GGR337H1",
    );
    const four = "GGR217H1 GGR221H1 GGR225H1 GGR251H1";
    expect(first(completion, four + " GGR491Y1").status).toBe("partial");
    expect(first(completion, four + " GGR491Y1 GGR252H1").status).toBe("met");
    expect(first(completion, four + " GGR320H1 GGR323H1").status).toBe("met");
    expect(first(completion, four + " GGR315H1 GGR337H1").status).not.toBe("met");
  });

  it("allows only one place per slash pair or year course before group conditions (ASSPE2030)", () => {
    const completion = page("Any 2 courses (1.0 credit) from GGR401H1 , GGR406H1 / JEG406H1 , GGR413H1 , GGR491Y1 , and 400-level courses in Group I. The total number of half courses from Group I (including 300-level courses) must not exceed 3 (1.5 credits). Up to one 0.5 credit can be used from GGR493Y1 , based on suitability of placement for this program, and approved by department.");
    for (const codes of ["GGR491Y1", "GGR406H1 JEG406H1", "GGR401H1 GGR493Y1"]) {
      expect(first(completion, codes).earnedCredits).toBe(0.5);
    }
    expect(first(completion, "GGR401H1 GGR413H1").status).toBe("met");
    expect(first(completion, "GGR491Y1 GGR406H1").status).toBe("met");
  });
});

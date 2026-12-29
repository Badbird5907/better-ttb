import type { Course } from "@better-ttb/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { buildRequisiteGraph, type EdgeKind } from "@/lib/requisites/graph";
import { buildFlowGraph } from "./PrereqGraph";
import { RequisiteSummary } from "./requisite-summary";

const EVERY_KIND: EdgeKind[] = ["prereq", "coreq", "recprep"];

function graphOf(prerequisites: Record<string, string>, recommendedPreparation: string | null = null) {
  return buildRequisiteGraph(
    Object.entries(prerequisites).map(
      ([code, prerequisitesText]) =>
        ({
          code,
          sectionCode: "F",
          cmCourseInfo: { prerequisitesText, corequisitesText: null, recommendedPreparation, exclusionsText: null },
        }) as unknown as Course,
    ),
  );
}

describe("buildFlowGraph", () => {
  const drawn = (code: string, prerequisite: string) => {
    const { nodes, edges } = buildFlowGraph(graphOf({ [code]: prerequisite }), code, 1, EVERY_KIND, {});
    const label = new Map(nodes.map(({ id, data }) => [id, data.kind === "course" ? data.code : data.kind === "req" ? data.text : data.label]));
    return edges.map((edge) => [label.get(edge.source), label.get(edge.target), edge.label]);
  };

  it("labels each course with the grade CSC207H1 asks for", () => {
    expect(drawn("CSC207H1", "60% or higher in CSC148H1/ 60% or higher in CSC111H1")).toEqual([
      ["CSC148H1", "1 of", "≥60%"],
      ["CSC111H1", "1 of", "≥60%"],
      ["1 of", "CSC207H1", undefined],
    ]);
  });

  it("labels a single required course and leaves other lines plain", () => {
    expect(drawn("MAT224H1", "MAT221H1(80%)/ MAT223H1")).toEqual([
      ["MAT221H1", "1 of", "≥80%"],
      ["MAT223H1", "1 of", undefined],
      ["1 of", "MAT224H1", undefined],
    ]);
    expect(drawn("CSC236H1", "60% or higher in CSC111H1")).toEqual([["CSC111H1", "CSC236H1", "≥60%"]]);
  });

  it("connects a course named in wording to the box with that wording", () => {
    const wording = "CSB349H1 is acceptable with permission of the instructor";
    expect(drawn("MGY470H1", `BCH311H1/ MGY311Y1 (Note: ${wording})`)).toContainEqual(["CSB349H1", wording, undefined]);
  });
});

describe("RequisiteSummary", () => {
  const summary = (...args: Parameters<typeof graphOf>) =>
    renderToStaticMarkup(<RequisiteSummary graph={graphOf(...args)} code="CSC207H1" />);

  it("does not call alternatives required", () => {
    const html = summary({
      CSC207H1: "60% or higher in CSC148H1/ 60% or higher in CSC148H5/ 60% or higher in CSCA48H3/ 60% or higher in CSC111H1",
      CSC209H1: "CSC207H1",
    });
    expect(html).toContain("Lists 4 courses as prerequisites or corequisites · Listed by 1 course<");
    expect(html).not.toContain("Requires");
  });

  it("leaves recommended preparation out of the count", () => {
    expect(summary({ CSC207H1: "" }, "CSC108H1")).toContain("Lists 0 courses");
  });
});

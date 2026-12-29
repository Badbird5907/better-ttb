import type { Course } from "@better-ttb/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { buildRequisiteGraph, type EdgeKind } from "@/lib/requisites/graph";
import { buildFlowGraph } from "./PrereqGraph";
import { RequisiteSummary } from "./requisite-summary";

const context = { completed: {}, historyComplete: true, planned: [], permissions: new Set<string>() };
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
    const { nodes, edges } = buildFlowGraph(graphOf({ [code]: prerequisite }), code, 1, EVERY_KIND, context);
    const label = new Map(nodes.map(({ id, data }) => [id, data.kind === "course" ? data.code : data.kind === "req" ? data.text : data.label]));
    return edges.map((edge) => [label.get(edge.source), label.get(edge.target), edge.label]);
  };

  it("checks the faculty route instead of accepting a different faculty's completed option", () => {
    const graph = graphOf({
      CSC309H1: "<p>CSC209H1/ CSC209H5</p><p><strong>Prerequisite for Faculty of Applied Science and Engineering students:</strong> ESC180H1/ ESC190H1</p>",
    });
    const draw = (faculty?: string) => buildFlowGraph(graph, "CSC309H1", 1, EVERY_KIND, {
      ...context, completed: { ESC180H1: 75 }, faculty,
    }).nodes;
    const arts = draw("ARTSC");
    expect(arts.some((node) => node.id === "c:ESC180H1")).toBe(false);
    expect(arts.find((node) => node.type === "gate")?.data).toMatchObject({ satisfied: false });
    expect(draw("APSC").find((node) => node.type === "gate")?.data).toMatchObject({ satisfied: true });
    expect(draw().find((node) => node.type === "gate")?.data).toMatchObject({ label: "By faculty", satisfied: false });
  });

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

  it("requires both the named course and the permission for a conditional alternative", () => {
    const wording = "CSB349H1 is acceptable with permission of the instructor";
    const edges = drawn("MGY470H1", `BCH311H1/ MGY311Y1 (Note: ${wording})`);
    expect(edges).toContainEqual(["CSB349H1", "ALL", undefined]);
    expect(edges).toContainEqual([wording, "ALL", undefined]);
    expect(edges).toContainEqual(["ALL", "1 of", undefined]);
  });

  it("drops the fall link when a pinned winter section requires a different course", () => {
    const courses = (["F", "S"] as const).map((sectionCode) => ({
      code: "CSC309H1", sectionCode, cmCourseInfo: { prerequisitesText: sectionCode === "F" ? "CSC207H1" : "CSC209H1" },
    } as Course));
    const { nodes } = buildFlowGraph(buildRequisiteGraph(courses), "CSC309H1", 1, EVERY_KIND, {
      ...context, planned: [{ courseCode: "CSC309H1", sectionCode: "S" }],
    });
    expect(nodes.map((node) => node.id)).toEqual(["c:CSC309H1", "c:CSC209H1"]);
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

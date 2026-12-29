import { demoCatalog } from "@/lib/demo/catalog";
import { FALL_2026 } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { collectCourseCodes, isGroupNode, type GroupNode, type ReqNode } from "./ast";
import { splitOptions } from "./availability";
import { buildRequisiteGraph } from "./graph";
import { parseRequisite } from "./parse";
import type { CompletedCourses } from "./satisfies";

const base = demoCatalog([FALL_2026]).courses[0]!;
const graph = buildRequisiteGraph(
  ["AAA100H1", "BBB100H1", "CCC100H1"].map((code) => ({ ...base, code, cmCourseInfo: null })),
);

function split(text: string, completed: CompletedCourses = {}) {
  const root = parseRequisite(text).root;
  if (!root || !isGroupNode(root)) throw new Error(`not a group: ${text}`);
  return outline(splitOptions(root, graph, completed));
}

function outline({ shown, folded }: { shown: ReqNode[]; folded: ReqNode[] }) {
  const codes = (nodes: ReqNode[]) => nodes.map((node) => collectCourseCodes(node).join("+"));
  return { shown: codes(shown), folded: codes(folded) };
}

describe("splitOptions", () => {
  it("folds alternatives the catalog doesn't offer", () => {
    expect(split("AAA100H1/ XXX100H5/ BBB100H1")).toEqual({
      shown: ["AAA100H1", "BBB100H1"],
      folded: ["XXX100H5"],
    });
  });

  it("folds a nested all-of when any part of it is unavailable", () => {
    expect(split("AAA100H1/ (BBB100H1, XXX100H5)/ (BBB100H1, CCC100H1)")).toEqual({
      shown: ["AAA100H1", "BBB100H1+CCC100H1"],
      folded: ["BBB100H1+XXX100H5"],
    });
  });

  it("keeps a full-year alternative when the remaining half cannot satisfy the credit total", () => {
    const group: GroupNode = {
      type: "nOf", n: 1, credits: 1,
      children: [{ type: "course", code: "AAA100H1" }, { type: "course", code: "XXX100Y5" }],
    };
    expect(splitOptions(group, graph, {}).folded).toEqual([]);
  });

  it("never folds a required course", () => {
    expect(split("AAA100H1, XXX100H5").folded).toEqual([]);
  });

  it("keeps options the student has already started", () => {
    expect(
      split("AAA100H1/ XXX100H5/ (BBB100H1, YYY100H5)", { XXX100H5: null, BBB100H1: 80 }).folded,
    ).toEqual([]);
  });

  it("shows everything when no option is available or the graph is missing", () => {
    expect(split("XXX100H5/ YYY100H5").shown).toEqual(["XXX100H5", "YYY100H5"]);
    const group: GroupNode = {
      type: "or",
      children: [{ type: "course", code: "AAA100H1" }, { type: "course", code: "XXX100H5" }],
    };
    expect(splitOptions(group, null, {}).folded).toEqual([]);
  });

  it("folds a counted group only while enough options remain", () => {
    const pick = (...codes: string[]): GroupNode => ({
      type: "nOf",
      n: 2,
      children: codes.map((code) => ({ type: "course", code })),
    });
    expect(outline(splitOptions(pick("XXX100H5", "AAA100H1"), graph, {}))).toEqual({
      shown: ["XXX100H5", "AAA100H1"],
      folded: [],
    });
    expect(outline(splitOptions(pick("XXX100H5", "AAA100H1", "BBB100H1"), graph, {}))).toEqual({
      shown: ["AAA100H1", "BBB100H1"],
      folded: ["XXX100H5"],
    });
  });
});

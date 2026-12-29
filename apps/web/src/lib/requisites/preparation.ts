import { isCourseNode, isGroupNode, type ParsedRequisite, type ReqNode } from "./ast";
import { CODE, CODE_LIST } from "./codes";
import type { RequisiteGraph } from "./graph";
import { htmlToLines } from "./text";

const ALONGSIDE = new RegExp(
  `^(?:recommended co-?requisite: ${CODE_LIST}|students are encouraged to take ${CODE_LIST} concurrently or prior to undertaking this course|` +
    `${CODE_LIST} (?:is|are) recommended as preparation or taken concurrently)\\.?$`, "i",
);
const SIMULTANEOUS = new RegExp(`^(${CODE}(?:\\s*/\\s*${CODE})+) (?:taken )?concurrently\\.?$`, "i");
const USING = new RegExp(`^If (?:using|students use) (${CODE}) to (?:meet|satisfy) (?:the )?(pre|co)requisites?,`, "i");

/** Only an unqualified choice of courses can identify the route from the transcript. */
function alternatives(root: ReqNode | null, code: string): string[] | undefined {
  if (!root || root.faculties || root.exceptFaculties) return;
  const groups = root.type === "and" && !root.label && !root.minAverage ? root.children : [root];
  for (const group of groups) {
    if (group.type !== "or" || group.faculties || group.exceptFaculties || !group.children.every(isCourseNode)) continue;
    if (group.children.some((item) => item.minGrade !== undefined || item.faculties || item.exceptFaculties)) continue;
    const codes = group.children.map((item) => item.code);
    if (codes.includes(code)) return codes.filter((other) => other !== code);
  }
}

function simultaneousLists(node: ReqNode): ReqNode {
  if (node.type === "text") {
    const list = node.text.match(SIMULTANEOUS);
    if (list) return { ...node, simultaneous: list[1]!.split(/\s*\/\s*/) };
  }
  if (!isGroupNode(node)) return node;
  const children = node.children.map(simultaneousLists);
  return children.some((child, i) => child !== node.children[i]) ? { ...node, children } : node;
}

/** Timing and route advice belongs to this offering's preparation alone. */
export function preparationRule(
  parsed: ParsedRequisite, source: string | null | undefined, host: string, prereq: ReqNode | null, coreq: ReqNode | null,
): ParsedRequisite {
  if (!parsed.root || !source) return parsed;
  const root = applyAdvice(parsed.root, htmlToLines(source).join(" "), host, prereq, coreq);
  if (root === parsed.root) return parsed;
  // Show recognized timing and field choices even when the original parse was only prose.
  return { ...parsed, root, confidence: parsed.confidence === "none" ? "partial" : parsed.confidence };
}

function applyAdvice(root: ReqNode, text: string, host: string, prereq: ReqNode | null, coreq: ReqNode | null): ReqNode {
  const others = text.match(/students are encouraged to take others prior to or concurrently with (\w+)/i);
  if (ALONGSIDE.test(text) || (others?.[1] === host && /only one of the corequisite courses is required/i.test(text))) {
    return { type: "text", text: "Before or concurrently", concurrentWith: root };
  }
  if (/concurrently/i.test(text)) return simultaneousLists(root);

  const using = text.match(USING);
  if (using && root.type === "or" && root.children.length === 2 && root.children[0]?.type === "course") {
    const concurrent = using[2]!.toLowerCase() === "co";
    const code = using[1]!;
    const other = alternatives(concurrent ? coreq : prereq, code);
    if (other) return { ...root.children[0], whenUsing: { code, other, concurrent, text } };
  }

  const intro = text.match(/^Introductory course in ([a-z ]+(?:, [a-z ]+)*, or [a-z ]+)\.?$/i);
  if (intro) {
    const fields = intro[1]!.split(/, (?:or )?/i);
    return { type: "or", children: fields.map((field) => ({ type: "text", text: "Introductory course in " + field })) };
  }
  return root;
}

/** A local course title can give positive evidence for an open field. Silence
 * about a field or disagreement between offerings still needs review. */
export function preparationEvidence(node: ReqNode, graph: RequisiteGraph, host: string, codes: string[]): ReqNode {
  if (isGroupNode(node)) {
    const children = node.children.map((child) => preparationEvidence(child, graph, host, codes));
    return { ...node, children };
  }
  const example = node.type === "credits" && node.raw.match(/\banother field that .+ such as ([a-z ]+)\.?$/i);
  const named = node.type === "text" && node.text.match(/^(introductory|another) course in ([a-z ]+)\.?$/i);
  const field = (example && example[1]?.toLowerCase()) || (named && named[2]?.toLowerCase());
  if (!field) return node;
  const matches = codes.filter((code) => {
    if (code === host || code.at(-1) !== host.at(-1)) return false;
    const offerings = graph.nodes.get(code)?.offerings;
    return offerings?.length && offerings.every((course) => {
      const title = (course.name ?? "").toLowerCase().trim();
      if (title === "introduction to " + field) return true;
      return (!named || named[1]!.toLowerCase() === "another") && (title === field || title === field + " independent study");
    });
  });
  if (!matches.length) return node;
  if (node.type === "credits") return { ...node, includedCodes: [...(node.includedCodes ?? []), ...matches] };
  return { type: "or", children: [node, ...matches.map((code): ReqNode => ({ type: "course", code }))] };
}

import { collectCourseCodes, isGroupNode, type GroupNode, type ReqNode } from "./ast";
import type { RequisiteGraph } from "./graph";
import type { CompletedCourses } from "./satisfies";

/**
 * Split a group's children into the ones worth showing up front and the ones
 * to fold away because the catalog can't satisfy them (other campuses, retired
 * courses). Everything under "all of" is required, so it is never folded, and
 * neither is anything the student has already taken.
 */
export function splitOptions(
  group: GroupNode,
  graph: RequisiteGraph | null,
  completed: CompletedCourses,
  planned: readonly { courseCode: string }[] = [],
): { shown: ReqNode[]; folded: ReqNode[] } {
  // A credit minimum can need two half courses even when one full course
  // would be enough. The count alone cannot tell us which options to fold.
  if (!graph || group.type === "and" || (group.type === "nOf" && group.credits !== undefined)) {
    return { shown: group.children, folded: [] };
  }

  const shown: ReqNode[] = [];
  const folded: ReqNode[] = [];
  for (const child of group.children) {
    // A faculty route is not an interchangeable option. Keep planned courses
    // visible too, even when an offering has left the current catalog.
    const keep = child.faculties || child.exceptFaculties ||
      (planned.length && collectCourseCodes(child).some((code) => planned.some((pin) => pin.courseCode === code)));
    if (!keep && isUnavailable(child, graph, completed)) folded.push(child);
    else shown.push(child);
  }

  // With too few options left to meet the group, the unavailable ones matter.
  const needed = group.type === "nOf" ? group.n : 1;
  return shown.length >= needed ? { shown, folded } : { shown: group.children, folded: [] };
}

function isUnavailable(
  node: ReqNode,
  graph: RequisiteGraph,
  completed: CompletedCourses,
): boolean {
  if (node.type === "course") {
    return !graph.nodes.get(node.code)?.inCatalog && !Object.hasOwn(completed, node.code);
  }

  if (
    !isGroupNode(node) ||
    collectCourseCodes(node).some((code) => Object.hasOwn(completed, code))
  ) {
    return false;
  }

  const available = node.children.filter(
    (child) => !isUnavailable(child, graph, completed),
  ).length;
  const needed =
    node.type === "and" ? node.children.length : node.type === "or" ? 1 : node.n;
  return available < needed;
}

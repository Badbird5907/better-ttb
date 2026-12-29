import type { Course, SectionCode } from "@better-ttb/shared";

import {
  collectCourseCodes, groupLabel, isGroupNode, type GroupNode, type ReqNode, type RequisiteKind,
} from "@/lib/requisites/ast";
import { courseRequirements } from "@/lib/requisites/conditions";
import { evaluateEligibility, evaluateRule } from "@/lib/requisites/eligibility";
import type { EligibilityContext, EligibilityStatus } from "@/lib/requisites/eligibility-types";
import { descendants, type RequisiteGraph } from "@/lib/requisites/graph";
import { eligibilityLabel } from "@/lib/requisites/use-eligibility";
import { preferredOffering } from "@/lib/requisites/use-graph";
import { FACULTY_LABELS } from "@/stores/term";

export const SECTION_LABELS: Record<SectionCode, string> = {
  F: "Fall",
  S: "Winter",
  Y: "Full year",
};

/** Bare links follow a pinned section when possible. Never substitute a different requested section. */
export function pathOffering(
  offerings: readonly Course[],
  context: EligibilityContext,
  sectionCode?: SectionCode,
): Course | null {
  if (sectionCode) return offerings.find((course) => course.sectionCode === sectionCode) ?? null;
  return offerings.find((course) => context.planned.some(
    (pin) => pin.courseCode === course.code && pin.sectionCode === course.sectionCode,
  )) ?? preferredOffering(offerings);
}

/** The graph indexes one offering per course. A pinned section can add or remove a link. */
export function linkedOfferings(graph: RequisiteGraph, code: string, context: EligibilityContext): Course[] {
  const dependents = descendants(graph, code, { depth: 1, kinds: ["prereq"] });
  for (const pin of context.planned) {
    if (pin.courseCode !== code) dependents.add(pin.courseCode);
  }

  const linked: Course[] = [];
  for (const dependent of dependents) {
    const course = pathOffering(graph.nodes.get(dependent)?.offerings ?? [], context);
    if (!course) continue;
    const { prereq } = courseRequirements(course, graph);
    if (prereq.ruleCodes.includes(code) || collectCourseCodes(prereq.root).includes(code)) linked.push(course);
  }
  return linked;
}

export function checkCourse(course: Course, graph: RequisiteGraph, context: EligibilityContext) {
  return {
    course,
    graph,
    context,
    requirements: courseRequirements(course, graph),
    result: evaluateEligibility(course, graph, context),
  };
}

export type CourseCheck = ReturnType<typeof checkCourse>;
export type RuleCheck = Pick<CourseCheck, "course" | "graph" | "context"> & { kind: RequisiteKind };

export function ruleStatus(node: ReqNode, { kind, course, graph, context }: RuleCheck) {
  return evaluateRule(node, kind, course, graph, context).status;
}

const faculties: Record<string, string> = { ...FACULTY_LABELS, ERIN: "UTM", SCAR: "UTSC" };

export function audienceLabel(node: ReqNode): string | null {
  const names = (codes: readonly string[]) => codes.map((code) => faculties[code] ?? code).join(", ");
  if (node.faculties?.length) return names(node.faculties);
  if (node.exceptFaculties?.length) return `Except ${names(node.exceptFaculties)}`;
  return null;
}

/** Only filter the display. The engine always sees the complete tree. */
export function appliesTo(node: ReqNode, faculty?: string): boolean {
  if (!faculty) return true;
  if (node.faculties && !node.faculties.includes(faculty)) return false;
  if (node.exceptFaculties?.includes(faculty)) return false;
  // A single audience can also be wrapped in a one-child OR.
  return !isGroupNode(node) || node.children.some((child) => appliesTo(child, faculty));
}

/** A faculty determines the route. The student cannot choose the easiest branch. */
export function groupHeading(node: GroupNode): string {
  if (node.type === "or" && node.children.every(audienceLabel)) return "By faculty";
  return groupLabel(node);
}

export function hasExplicitTiming(node: ReqNode): boolean {
  return node.type === "course" ? !!node.timing : isGroupNode(node) && node.children.some(hasExplicitTiming);
}

/** A pin alone says nothing about whether the timing or grade works. */
export function courseEvidence(
  code: string,
  context: EligibilityContext,
  status: EligibilityStatus,
  timing?: Extract<ReqNode, { type: "course" }>["timing"],
): string | undefined {
  const deadline = timing === "prior" ? "Complete beforehand" : timing === "concurrent" && status !== "review" ? "Take concurrently" : undefined;
  const grade = context.completed[code];
  const terms = context.planned.filter((entry) => entry.courseCode === code)
    .map((entry) => SECTION_LABELS[entry.sectionCode]);
  if (grade === undefined && !terms.length) return deadline;
  const evidence = [deadline, grade == null ? null : `${grade}%`, ...terms];
  return [...evidence, eligibilityLabel(status)].filter(Boolean).join(" · ");
}

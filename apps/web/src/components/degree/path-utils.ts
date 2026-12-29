import { courseLevel, type SectionCode } from "@better-ttb/shared";

import { isGroupNode, type ReqNode } from "@/lib/requisites/ast";
import { evaluateEligibility } from "@/lib/requisites/eligibility";
import type { EligibilityContext, EligibilityStatus } from "@/lib/requisites/eligibility-types";
import type { RequisiteGraph } from "@/lib/requisites/graph";
import { audienceLabel, groupHeading, linkedOfferings, ruleStatus, type RuleCheck } from "@/components/course/rule-view";

/**
 * Pure helpers behind {@link import("./course-path-view").CoursePathView}.
 *
 * The path view trades completeness for legibility: instead of rendering the
 * requisite AST verbatim (nested ALL OF / ONE OF badges), it flattens the top
 * level into a numbered checklist of independent requirements.
 */

// ---------------------------------------------------------------------------
// Requirement rows
// ---------------------------------------------------------------------------

export interface RequirementRow {
  /** Stable-enough key for React lists. */
  id: string;
  node: ReqNode;
}

/**
 * Flatten a prerequisite AST into reading-order rows.
 *
 * A top-level `and` becomes one row per child (that is the "checklist" shape:
 * every row must independently be satisfied). Nested `and`s one level down are
 * spliced in too, since `A and (B and C)` reads identically to `A, B, C`.
 * Anything else (a bare course, a single `or`, a credits blob) is a single row,
 * and so is a group labelled for some students, which would lose its label.
 */
export function flattenRequirementRows(root: ReqNode | null): RequirementRow[] {
  if (root === null) {
    return [];
  }

  const flat = spliceAnd(root).flatMap(spliceAnd);

  return flat.map((node, index) => ({ id: `${index}:${nodeKey(node)}`, node }));
}

function spliceAnd(node: ReqNode): ReqNode[] {
  return node.type === "and" && !node.label && node.minAverage === undefined && !audienceLabel(node)
    ? node.children
    : [node];
}

function nodeKey(node: ReqNode): string {
  switch (node.type) {
    case "course":
      return node.code;
    case "credits":
      return node.raw.slice(0, 32);
    case "text":
      return node.text.slice(0, 32);
    default:
      return `${node.type}:${node.children.length}`;
  }
}

/** Inline label for a requirement row's alternatives ("One of", "2 of", …). */
export function rowLabel(node: ReqNode): string | null {
  return isGroupNode(node) ? groupHeading(node) : null;
}

/** Children to render inline for a group row; `null` for leaf rows. */
export function rowOptions(node: ReqNode): ReqNode[] | null {
  return isGroupNode(node) ? node.children : null;
}

export function summarizeRows(
  rows: readonly RequirementRow[],
  rule: RuleCheck,
): { total: number; satisfied: number; unverified: number } {
  let satisfied = 0;
  let unverified = 0;

  for (const row of rows) {
    const status = ruleStatus(row.node, rule);
    if (status === "review" || status === "grade-pending") unverified += 1;
    if (status === "met") satisfied += 1;
  }

  return { total: rows.length, satisfied, unverified };
}

// ---------------------------------------------------------------------------
// Course code facts
// ---------------------------------------------------------------------------

const CREDIT_SUFFIX = /([HY])\d$/;

/** Credit weight implied by the code suffix (H = 0.5, Y = 1.0). */
export function creditWeightFromCode(code: string): number | null {
  const match = CREDIT_SUFFIX.exec(code.trim().toUpperCase());
  const suffix = match?.[1];

  if (suffix === undefined) {
    return null;
  }

  return suffix === "Y" ? 1 : 0.5;
}

export function formatCreditWeight(weight: number): string {
  return `${weight.toFixed(1)} credit${weight === 1 ? "" : "s"}`;
}

export function levelLabel(level: number | null): string {
  return level === null ? "Other" : `${level}-level`;
}

// ---------------------------------------------------------------------------
// "After" zone
// ---------------------------------------------------------------------------

export interface UnlockedCourse {
  code: string;
  sectionCode: SectionCode;
  level: number | null;
  status: EligibilityStatus;
}

const UNLOCK_RANK: Record<EligibilityStatus, number> = {
  "on-track": 0,
  met: 1,
  "grade-pending": 2,
  review: 3,
  missing: 4,
  "none-listed": 5,
};

/** Check both requirements for the actual dependent offering, including the term of each pin. */
export function computeUnlockedCourses(
  graph: RequisiteGraph,
  code: string,
  context: EligibilityContext,
): UnlockedCourse[] {
  const unlocked = linkedOfferings(graph, code, context).map((course) => ({
    code: course.code,
    sectionCode: course.sectionCode,
    level: courseLevel(course.code),
    status: evaluateEligibility(course, graph, context).status,
  }));

  unlocked.sort((a, b) => {
    const rank = UNLOCK_RANK[a.status] - UNLOCK_RANK[b.status];

    if (rank !== 0) {
      return rank;
    }

    const level = (a.level ?? 900) - (b.level ?? 900);

    return level !== 0 ? level : a.code.localeCompare(b.code);
  });

  return unlocked;
}

export interface UnlockGroup {
  level: number | null;
  label: string;
  courses: UnlockedCourse[];
}

/** Group already-sorted unlocks by study level, preserving level order. */
export function groupUnlocksByLevel(
  unlocked: readonly UnlockedCourse[],
): UnlockGroup[] {
  const byLevel = new Map<number, UnlockedCourse[]>();
  const other: UnlockedCourse[] = [];

  for (const course of unlocked) {
    if (course.level === null) {
      other.push(course);
      continue;
    }

    const existing = byLevel.get(course.level);

    if (existing) {
      existing.push(course);
    } else {
      byLevel.set(course.level, [course]);
    }
  }

  const groups: UnlockGroup[] = [...byLevel.entries()]
    .sort(([a], [b]) => a - b)
    .map(([level, courses]) => ({
      level,
      label: levelLabel(level),
      courses,
    }));

  if (other.length > 0) {
    groups.push({ level: null, label: levelLabel(null), courses: other });
  }

  return groups;
}

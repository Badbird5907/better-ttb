import { formatCredits } from "@/lib/credits";

/** An amount of credit, e.g. "1.5 credits of 300+ level CSC courses". */
export interface CreditsNode {
  type: "credits";
  raw: string;
  /** The host campus for subject and distribution minima. */
  campus?: string;
  /** Set for "3.0 credits in PHL, including ...". What stands beside it is part of the total. */
  includes?: true;
  /** A following list explicitly identifies courses in this field. */
  includedCodes?: string[];
  /** Rules beside it whose courses do not clearly count here again. */
  besides?: ReqNode[];
}

/** "two of A, B, C", or "1.0 credit from A, B, C". */
export interface CountNode {
  type: "nOf";
  /** With `credits`, only the fewest courses it can take. */
  n: number;
  credits?: number;
  children: ReqNode[];
  /** Set for "an additional 0.5 credit from A, B", which comes on top of `besides`. */
  additional?: true;
  /** The rules beside it, when it is `additional`. */
  besides?: ReqNode[];
}

/** Restrictions on a route, or the meaning of prose on that route. */
export type RuleAnnotations = {
  faculties?: readonly string[];
  exceptFaculties?: readonly string[];
  concurrentWith?: ReqNode;
  /** A named course can settle a prose condition without a placement result. */
  courseEvidence?: { completed: string[] } | { sameYear: string };
  /** A concurrent-only list, without a stated prior-completion alternative. */
  simultaneous?: readonly string[];
  whenUsing?: { code: string; other: string[]; concurrent: boolean; text: string };
  condition?: "permission" | "equivalence" | "gpa" | "standing" | "review";
};

export type ReqNode = RuleAnnotations & (
  | {
      type: "course";
      code: string;
      minGrade?: number; // percent, e.g. 70
      /** Overrides the field default for this course alone. */
      timing?: "prior" | "concurrent";
      /** A different requirement applies if the student already passed this course. */
      afterCompletion?: string;
    }
  // A labelled group stays together, e.g. a particular audience or a shared mark.
  | { type: "and"; children: ReqNode[]; label?: string; minAverage?: number }
  | { type: "or"; children: ReqNode[] }
  | CountNode
  | CreditsNode
  | { type: "text"; text: string; ifTaken?: readonly string[] }
);

export type ParseConfidence = "full" | "partial" | "none";

export interface ParsedRequisite {
  root: ReqNode | null; // null = no requirement listed
  confidence: ParseConfidence; // "none" => UI must fall back to raw HTML
  notes: string[]; // stripped "Note:" sentences + secondary audience paragraphs
  courseCodes: string[]; // ALL unique course codes found anywhere in the blob
  ruleCodes: string[]; // the course codes the rules ask for, also those inside wording kept as text
}

export type RequisiteKind = "prereq" | "coreq" | "recprep";

/** Where a requisite text comes from, when that changes how it reads. */
export interface RequisiteContext {
  /** Drops the course from its own requirement. */
  courseCode?: string | undefined;
  /** Some courses put an explicit prerequisite exemption in the corequisite field. */
  corequisitesText?: string | null | undefined;
  /** To compare an additional corequisite or recommendation with the prerequisite. */
  prerequisitesText?: string | null | undefined;
  /** Only offered codes can disambiguate a printed abbreviation. */
  catalogue?: { has(code: string): boolean } | undefined;
  /** "Recommended" only states a rule in recommended preparation. */
  kind?: RequisiteKind | undefined;
}

export type GroupNode = Extract<ReqNode, { type: "and" | "or" | "nOf" }>;

export function isGroupNode(node: ReqNode): node is GroupNode {
  return node.type === "and" || node.type === "or" || node.type === "nOf";
}

export function isCourseNode(
  node: ReqNode,
): node is Extract<ReqNode, { type: "course" }> {
  return node.type === "course";
}

export function isAndNode(node: ReqNode): node is Extract<ReqNode, { type: "and" }> {
  return node.type === "and";
}

export function isOrNode(node: ReqNode): node is Extract<ReqNode, { type: "or" }> {
  return node.type === "or";
}

export function isNOfNode(node: ReqNode): node is Extract<ReqNode, { type: "nOf" }> {
  return node.type === "nOf";
}

export function isCreditsNode(
  node: ReqNode,
): node is Extract<ReqNode, { type: "credits" }> {
  return node.type === "credits";
}

export function isTextNode(
  node: ReqNode,
): node is Extract<ReqNode, { type: "text" }> {
  return node.type === "text";
}

/** Collect every course code referenced by an AST (deduped, traversal order). */
export function collectCourseCodes(node: ReqNode | null): string[] {
  const codes: string[] = [];
  const seen = new Set<string>();

  const walk = (current: ReqNode): void => {
    if (isCourseNode(current)) {
      if (!seen.has(current.code)) {
        seen.add(current.code);
        codes.push(current.code);
      }
      return;
    }

    if (isGroupNode(current)) {
      current.children.forEach(walk);
    }
  };

  if (node) {
    walk(node);
  }

  return codes;
}

/** Replaces each course of an AST. */
export function mapCourses(
  node: ReqNode,
  change: (course: Extract<ReqNode, { type: "course" }>) => ReqNode,
): ReqNode {
  if (node.type === "course") return change(node);
  if (!isGroupNode(node)) return node;
  return { ...node, children: node.children.map((child) => mapCourses(child, change)) };
}

/** True when the AST contains at least one free-text leaf. */
export function containsTextLeaf(node: ReqNode | null): boolean {
  if (!node) {
    return false;
  }

  if (isTextNode(node)) {
    return true;
  }

  return isGroupNode(node) && node.children.some(containsTextLeaf);
}

/** True when the AST contains at least one course or credits leaf. */
export function containsStructuralLeaf(node: ReqNode | null): boolean {
  if (!node) {
    return false;
  }

  if (isCourseNode(node) || isCreditsNode(node)) {
    return true;
  }

  return isGroupNode(node) && node.children.some(containsStructuralLeaf);
}

/** "All of", "One of", "2 of" or "1.0 credit from", after the students a labelled group is for. */
export function groupLabel(node: GroupNode): string {
  if (node.type === "or") return "One of";
  if (node.type === "nOf") {
    return node.credits === undefined
      ? `${node.n} of`
      : `${formatCredits(node.credits)} ${node.additional ? "additional " : ""}credit${node.credits > 1 ? "s" : ""} from`;
  }
  if (node.label === undefined) return "All of";
  return node.children.length > 1 ? `${node.label}: all of` : node.label;
}

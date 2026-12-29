import { isGroupNode, type CreditsNode, type ReqNode } from "./ast";
import { coversBoth, creditProgress, creditsFor, isAdditional, type CreditWeights } from "./credits";

export type ReqStatus = "met" | "unmet" | "unknown";
export type CompletedCourses = Readonly<Record<string, number | null>>;

export function courseStatus(
  code: string,
  minGrade: number | undefined,
  completed: CompletedCourses,
): ReqStatus {
  const normalizedCode = code.trim().toUpperCase();

  if (!Object.prototype.hasOwnProperty.call(completed, normalizedCode)) {
    return "unmet";
  }

  const grade = completed[normalizedCode] ?? null;

  if (minGrade === undefined) {
    return "met";
  }

  if (grade === null) {
    return "unknown";
  }

  return grade >= minGrade ? "met" : "unmet";
}

/** Pass the published `weights` whenever the catalog is loaded, as not every H course is worth 0.5. */
export function evaluateReq(
  node: ReqNode | null,
  completed: CompletedCourses,
  weights?: CreditWeights,
): ReqStatus {
  if (node === null) {
    return "unknown";
  }

  if (node.type === "course") {
    return courseStatus(node.code, node.minGrade, completed);
  }

  if (node.type === "credits") {
    return creditStatus(node, completed, weights);
  }

  if (node.type === "text") {
    return "unknown";
  }

  const childStatuses = node.children.map((child) =>
    evaluateReq(child, completed, weights),
  );

  if (node.type === "and") {
    if (childStatuses.every((status) => status === "met")) {
      return "met";
    }

    if (childStatuses.some((status) => status === "unmet")) {
      return "unmet";
    }

    return "unknown";
  }

  if (node.type === "or") {
    if (childStatuses.some((status) => status === "met")) {
      return "met";
    }

    if (childStatuses.every((status) => status === "unmet")) {
      return "unmet";
    }

    return "unknown";
  }

  // "1.0 credit from A, B, C" adds up credits, and "2 of" counts courses.
  const size = (status: ReqStatus): number => {
    const matching = node.children.filter((_child, index) => childStatuses[index] === status);
    return node.credits === undefined
      ? matching.length
      : creditsFor(matching.flatMap((child) => coursesUsed(child, completed)), weights);
  };
  const needed = node.credits ?? node.n;
  const met = size("met");

  if (met >= needed) {
    return "met";
  }

  return met + size("unknown") < needed ? "unmet" : "unknown";
}

function creditStatus(node: CreditsNode, completed: CompletedCourses, weights?: CreditWeights): ReqStatus {
  const status = creditProgress(node.raw, Object.keys(completed), weights)?.status ?? "unknown";
  const additional = isAdditional(node);
  const besides = node.besides ?? [];
  if (status === "unmet" || besides.length === 0) return status === "met" && additional ? "unknown" : status;

  const cost = (codes: readonly string[]) => creditProgress(node.raw, codes, weights)?.earned ?? 0;
  const used = new Set(besides.flatMap((rule) => coursesUsed(rule, completed, cost)));
  const left = Object.keys(completed).filter((code) => !used.has(code));
  const alone = creditProgress(node.raw, left, weights)!.status;
  // Without "additional", the calendar does not say if a course counts for both.
  if (!additional) return alone === status ? status : "unknown";
  if (alone !== "met") return alone;

  const total = besides.every(
    (rule) => rule.type !== "credits" || coversBoth(rule.raw, node.raw, Object.keys(completed), weights),
  );
  // "10.0 credits, INS201Y1, plus 2.0 additional INS credits" may mean 10.0 or 12.0 in all.
  return total ? "met" : besides.every(({ type }) => type === "credits") ? "unmet" : "unknown";
}

/** The completed courses that `node` needs, taking met options first and then the lowest `cost`. */
function coursesUsed(
  node: ReqNode,
  completed: CompletedCourses,
  cost: (codes: readonly string[]) => number = creditsFor,
): string[] {
  if (node.type === "course") {
    return courseStatus(node.code, node.minGrade, completed) === "unmet" ? [] : [node.code];
  }
  if (!isGroupNode(node)) return [];
  if (node.type === "and") return node.children.flatMap((child) => coursesUsed(child, completed, cost));

  const options = node.children
    .map((child) => ({ status: evaluateReq(child, completed), codes: coursesUsed(child, completed, cost) }))
    .filter(({ status }) => status !== "unmet")
    .sort(
      (left, right) =>
        Number(right.status === "met") - Number(left.status === "met") || cost(left.codes) - cost(right.codes),
    );
  return options.slice(0, node.type === "or" ? 1 : node.n).flatMap(({ codes }) => codes);
}

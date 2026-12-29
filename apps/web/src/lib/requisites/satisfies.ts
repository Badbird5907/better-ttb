import { passedCourses, PASS_MARK } from "@/lib/passed-courses";
import { isGroupNode, type CountNode, type CreditsNode, type ReqNode } from "./ast";
import {
  coversBoth,
  creditProgress,
  creditsFor,
  creditsTowards,
  hasIncludedMinimum,
  isAdditional,
  type CreditWeights,
} from "./credits";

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

  if (grade !== null && grade < PASS_MARK) return "unmet";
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
  return evaluatePassed(node, passedCourses(completed), weights);
}

function evaluatePassed(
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
    evaluatePassed(child, completed, weights),
  );

  if (node.type === "and") {
    if (childStatuses.every((status) => status === "met")) {
      if (node.minAverage === undefined) return "met";
      const [first, second] = node.children;
      if (first?.type !== "course" || second?.type !== "course") return "unknown";
      const a = completed[first.code];
      const b = completed[second.code];
      if (((a ?? 100) + (b ?? 100)) / 2 < node.minAverage) return "unmet";
      return a == null || b == null ? "unknown" : "met";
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

  if (node.credits !== undefined) {
    return listStatus(node, node.credits, completed, weights);
  }

  const count = (status: ReqStatus) => childStatuses.filter((childStatus) => childStatus === status).length;
  if (count("met") >= node.n) {
    return "met";
  }

  return count("met") + count("unknown") < node.n ? "unmet" : "unknown";
}

/** Adds up the credits of "1.0 credit from A/B, C, D". */
function listStatus(
  node: CountNode,
  needed: number,
  completed: CompletedCourses,
  weights?: CreditWeights,
): ReqStatus {
  // With both A and B done it may take only one of them, so that is not clear.
  if (creditsFor(node.children.flatMap((child) => coursesDone(child, completed)), weights) < needed) return "unmet";

  const counted = node.children
    .filter((child) => evaluateReq(child, completed, weights) === "met")
    // When either a half or a full credit is available, take the larger one.
    .flatMap((child) => coursesUsed(child, completed, (codes) => -creditsFor(codes, weights)));
  if (creditsFor(counted, weights) < needed) return "unknown";
  if (!node.additional) return "met";

  // "An additional 0.5 credit from A, B": the rules beside it need their own courses.
  const { besides = [] } = node;
  const leavesEnough = (taken: readonly string[]) => {
    const left = Object.fromEntries(Object.entries(completed).filter(([code]) => !taken.includes(code)));
    return besides.every((rule) => {
      if (rule.type === "credits" && hasIncludedMinimum(rule)) {
        return creditProgress(rule, Object.keys(completed), weights, new Set(taken), completed)?.status === "met";
      }
      return evaluateReq(rule, left, weights) === "met";
    });
  };
  const canTake = (taken: readonly string[], from: number): boolean =>
    creditsFor(taken, weights) >= needed
      ? leavesEnough(taken)
      : counted.slice(from).some((code, index) => canTake([...taken, code], from + index + 1));
  if (besides.length > 0 && canTake([], 0)) return "met";
  // On top of "14.0 credits", it may mean 14.0 or 14.5 in all.
  return besides.length === 0 || besides.some(({ type }) => type === "credits") ? "unknown" : "unmet";
}

/** Every completed course that `node` names, on both sides of a choice. */
function coursesDone(node: ReqNode, completed: CompletedCourses): string[] {
  if (node.type === "and" && evaluateReq(node, completed) === "unmet") return [];
  if (isGroupNode(node)) return node.children.flatMap((child) => coursesDone(child, completed));
  return node.type === "course" && courseStatus(node.code, node.minGrade, completed) !== "unmet" ? [node.code] : [];
}

function creditStatus(node: CreditsNode, completed: CompletedCourses, weights?: CreditWeights): ReqStatus {
  const progress = (used?: ReadonlySet<string>) =>
    creditProgress(node, Object.keys(completed), weights, used, completed)?.status ?? "unknown";
  const status = progress();
  const additional = isAdditional(node);
  const besides = node.besides ?? [];
  if (status === "unmet" || besides.length === 0) return status === "met" && additional ? "unknown" : status;

  const cost = (codes: readonly string[]) => creditsTowards(node, codes, weights);
  const used = new Set(besides.flatMap((rule) => coursesUsed(rule, completed, cost)));
  const alone = progress(used);
  // Without "additional", the calendar does not say if a course counts for both.
  if (!additional) return alone === status ? status : "unknown";
  // A focus may need review even though the combined minimum is impossible.
  if (alone === "unmet") return alone;

  for (const rule of besides) {
    if (rule.type !== "credits") continue;
    const total = coversBoth(rule, node, completed, weights, used);
    // "10.0 credits, INS201Y1, plus 2.0 additional INS credits" may mean 10.0 or 12.0 in all.
    if (total !== "met") return besides.every(({ type }) => type === "credits") ? total : "unknown";
  }
  return alone;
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

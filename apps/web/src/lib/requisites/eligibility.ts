import { passedCourses } from "@/lib/passed-courses";
import { courseLevel, courseSubject, type Course } from "@better-ttb/shared";

import {
  collectCourseCodes,
  groupLabel,
  isCourseNode,
  isGroupNode,
  type ParsedRequisite,
  type ReqNode,
  type RequisiteKind,
} from "./ast";
import { CODE_LIST } from "./codes";
import { courseRequirements } from "./conditions";
import { creditProgress, creditsFor, matchCredits } from "./credits";
import { descriptionStatus } from "./course-descriptions";
import type { EligibilityContext, EligibilityResult, EligibilityStatus, RuleResult } from "./eligibility-types";
import { creditWeights, type RequisiteGraph } from "./graph";
import { cscGpaOption } from "./offering-notes";
import { preparationEvidence } from "./preparation";
import { evaluateReq, type CompletedCourses } from "./satisfies";

function result(status: EligibilityStatus, reasons: string[] = [], options: string[] = []): RuleResult {
  return { status, reasons: [...new Set(reasons)], options: [...new Set(options)] };
}

// For "n of", the nth best result decides. AND needs every rule and OR needs one.
const order: EligibilityStatus[] = ["met", "on-track", "grade-pending", "review", "missing"];

function combine(rules: RuleResult[], count?: number): RuleResult {
  const listed = rules.filter((rule) => rule.status !== "none-listed");
  if (!listed.length) return result("none-listed");
  const needed = count ?? listed.length;
  const statuses = listed.map(({ status }) => order.indexOf(status)).sort((a, b) => a - b);
  const status = order[statuses[needed - 1]!] ?? "missing";
  if (status === "met" || status === "on-track") return result(status);

  const alternatives = needed < listed.length;
  const relevant = alternatives && status === "grade-pending"
    ? listed.filter((rule) => rule.status === status)
    : listed;
  const reasons = relevant.flatMap((rule) => rule.reasons);
  const options = relevant.flatMap((rule) => rule.options);
  if (!alternatives || relevant.length === 1) return result(status, reasons, options);
  const choices = relevant.filter((rule) => rule.reasons.length).map(({ reasons }) =>
    reasons.length === 1 ? reasons[0]! : `(${reasons.join(" and ")})`,
  );
  const remaining = needed - listed.filter((rule) => rule.status === "met" || rule.status === "on-track").length;
  return result(status, [remaining > 1 ? `${remaining} of ${choices.join(", ")}` : choices.join(" or ")], options);
}

function audiences(context: EligibilityContext, ...roots: (ReqNode | null)[]): string[] {
  if (context.faculty) return [context.faculty];
  const faculties = new Set([""]); // Also check the ordinary route outside the named faculties.
  function visit(node: ReqNode | null) {
    if (!node) return;
    node.faculties?.forEach((faculty) => faculties.add(faculty));
    node.exceptFaculties?.forEach((faculty) => faculties.add(faculty));
    if (node.concurrentWith) visit(node.concurrentWith);
    if (isGroupNode(node)) node.children.forEach(visit);
    if (node.type === "credits" || node.type === "nOf") node.besides?.forEach(visit);
  }
  roots.forEach(visit);
  return [...faculties];
}

function consensus(results: RuleResult[]): RuleResult {
  const first = results[0]!;
  if (results.length === 1) return first;
  const different = results.some((rule) => rule.status !== first.status);
  if (different && results.every((rule) => rule.status === "met" || rule.status === "none-listed")) {
    return result("met");
  }
  if (!different && results.every((rule) => rule.reasons.join("\n") === first.reasons.join("\n"))) return first;
  // Don't suggest a course that only works for a student in one of the faculties.
  const options = first.options.filter((code) => results.every((rule) => rule.options.includes(code)));
  const common = first.reasons.filter((reason) => results.every((rule) => rule.reasons.includes(reason)));
  const reasons = ["Select your faculty to check which requirements apply.", ...common];
  return result(different ? "review" : first.status, reasons, options);
}

/** Remove inapplicable alternatives before counting courses or reserving credits for sibling rules. */
export function forFaculty(node: ReqNode, faculty: string): ReqNode | null {
  if ((node.faculties && !node.faculties.includes(faculty)) || node.exceptFaculties?.includes(faculty)) return null;
  const applicable = (nodes: ReqNode[]) => nodes.map((child) => forFaculty(child, faculty)).filter((child) => child !== null);
  if (node.type === "text" && node.concurrentWith) {
    const concurrentWith = forFaculty(node.concurrentWith, faculty);
    return concurrentWith && { ...node, concurrentWith };
  }
  if ((node.type === "credits" || node.type === "nOf") && node.besides) {
    node = { ...node, besides: applicable(node.besides) };
  }
  if (!isGroupNode(node)) return node;
  const children = applicable(node.children);
  return children.length ? { ...node, children } : null;
}

/** A concurrent option also covers prior completion of the same choices at the same grades. */
function companionOption(children: ReqNode[]): ReqNode | undefined {
  const text = children.find((child) => child.type === "text" && child.concurrentWith);
  const companion = text?.concurrentWith;
  if (!companion) return;
  const choices = companion.type === "or" ? companion.children : [companion];
  const covered = children.every((child) => child === text || (child.type === "course" &&
    choices.some((choice) => choice.type === "course" && choice.code === child.code && choice.minGrade === child.minGrade)));
  if (covered) return companion;
}

function plannedCourses(course: Course, context: EligibilityContext, concurrent: boolean): CompletedCourses {
  const planned: Record<string, null> = {};
  for (const { courseCode, sectionCode, previousYear } of context.planned) {
    if (courseCode === course.code) continue;
    // F and Y start together. Only F finishes before S starts.
    const prior = previousYear || (sectionCode === "F" && course.sectionCode === "S");
    const startsInTime = sectionCode !== "S" || course.sectionCode === "S";
    if (prior || (concurrent && startsInTime)) planned[courseCode] = null;
  }
  return Object.keys(planned).length ? { ...planned, ...context.completed } : context.completed;
}

// Calendar and timetable can disagree on whether the boundary itself is allowed.
// Only completed credits count at enrolment, never projected courses.
const ENROLMENT_LIMIT = /^(?:please note you may only enroll? in this course if you )?have completed (?:less than|no more than) (\d+(?:\.\d+)?) (?:degree credits|credits towards a degree program) at the time of enrolment\.?$/i;

// Match the entire condition. Annual, recent-credit and subject-specific
// averages cannot be checked against a student's cumulative GPA.
const CUMULATIVE_GPA = /^(?:students must (?:also )?have (?:achieved )?)?(?:a )?(?:minimum )?(?:cgpa|cumulative (?:gpa|grade point average)) (?:of )?(?:at least )?(\d(?:\.\d+)?)(?: or (?:higher|above|better))?(?: is required)?\.?$/i;
const NUMBER_BEFORE_GPA = /^(\d(?:\.\d+)?) cgpa\.?$/i;
const PROGRAM_OPTION = /^(.+?) or enrolment in a (?:CSC|Computer Science|Mathematics) Subject POSt(?: or enrolment in a non-CSC Subject POSt for which this specific course is a program requirement)?\.?$/i;
const OUTSIDE_PROGRAM = new RegExp(
  "^students not in the program(?:, including minors in economics,)? are required to have a (CGPA of [\\d.]+ or better) " +
  "if they want to enroll? in (?:in )?" + CODE_LIST + "\\.?$", "i",
);

function checkGpa(text: string, reported: number | undefined): RuleResult {
  if (reported === undefined || !Number.isFinite(reported) || reported < 0 || reported > 4) return result("review", [text]);
  // When a program can waive the minimum, a lower GPA alone proves nothing.
  const conditional = (text.match(PROGRAM_OPTION) ?? text.match(OUTSIDE_PROGRAM))?.[1] ?? cscGpaOption(text);
  const rule = conditional ?? text;
  const minimum = Number((rule.match(CUMULATIVE_GPA) ?? rule.match(NUMBER_BEFORE_GPA))?.[1]);
  if (!Number.isFinite(minimum) || minimum > 4) return result("review", [text]);
  if (reported >= minimum) return result("met");
  if (conditional) return result("review", [text]);
  return result("missing", [`Cumulative GPA of at least ${minimum} (reported ${reported})`]);
}

/** A level can rule a course out, but cannot establish its topic or program.
 * Every alternative must start with a level before we can rule the list out. */
function lacksCourseLevel(text: string, projected: CompletedCourses): boolean {
  if (!/\d00-level/i.test(text) || /\b(?:unless|except|equivalent|higher|above|if|without)\b/i.test(text)) return false;
  const options = text.replace(/^completion of /i, "").split(/ or /i);
  return options.every((option, index) => {
    // A shared noun can follow several levels, e.g. "RLG300- or RLG400-level course".
    const level = option.match(/^(?:the required |an? |any |other )?([A-Z]{3})?([1-4]00)-(.*)$/i);
    if (!level) return false;
    const shared = index < options.length - 1 && /^(?:level)?$/i.test(level[3]!);
    if (!shared && !/^level (?:[a-z ]+ )?courses?(?:work)?\b/i.test(level[3]!)) return false;
    const subject = level[1]?.toUpperCase();
    return !Object.keys(projected).some((code) => {
      const number = courseLevel(code);
      return !number || (number === Number(level[2]) && (!subject || courseSubject(code) === subject));
    });
  });
}

function checker(course: Course, graph: RequisiteGraph, context: EligibilityContext) {
  const completed = passedCourses(context.completed);
  const { historyComplete } = context;
  // A stale pin still needs a warning in the plan. It cannot satisfy a rule.
  // A previous year's offerings need not exist in this year's timetable.
  const planned = context.planned.filter(({ courseCode, sectionCode, previousYear }) =>
    previousYear || graph.nodes.get(courseCode)?.offerings.some(
      (offering) => offering.sectionCode === sectionCode && offering.cancelInd !== "Y",
    ),
  );
  context = { ...context, completed, planned };
  const weights = creditWeights(graph);
  const earlier = plannedCourses(course, context, false);
  const throughStart = plannedCourses(course, context, true);
  const gap = (reason: string, options: string[] = []) => historyComplete
    ? result("missing", [reason], options)
    : result("review", [`Check your completed courses for ${reason}`], options);

  function check(node: ReqNode, concurrent: boolean): RuleResult {
    if (node.type === "course" && node.timing === "concurrent") {
      if (node.afterCompletion && Object.hasOwn(earlier, node.code)) return result("review", [node.afterCompletion]);
      if (node.afterCompletion && !historyComplete) {
        return result("review", [`Check whether you completed ${node.code} and need ${node.afterCompletion}.`]);
      }
      // An earlier pass cannot prove enrolment at the start of this offering.
      const enrolled = context.planned.some(({ courseCode, sectionCode, previousYear }) =>
        !previousYear && courseCode === node.code && (sectionCode === "Y" ||
          sectionCode === (course.sectionCode === "S" ? "S" : "F")));
      if (!enrolled) return result("missing", [`${node.code} concurrently with ${course.code}`], [node.code]);
      return node.minGrade === undefined ? result("on-track")
        : result("grade-pending", [`Check whether ${node.code} meets the ${node.minGrade}% minimum`]);
    }
    if (node.type === "course" && node.timing === "prior") concurrent = false;
    const projected = concurrent ? throughStart : earlier;
    const when = concurrent ? "before or concurrently with" : "before";
    if (node.type === "text") {
      if (node.ifTaken && historyComplete && !node.ifTaken.some((code) =>
        Object.hasOwn(completed, code) || context.planned.some((pin) => pin.courseCode === code))) return result("met");
      if (node.concurrentWith) return check(node.concurrentWith, true);
      const simultaneous = node.simultaneous;
      if (simultaneous) {
        const start = course.sectionCode === "S" ? "S" : "F";
        const together = context.planned.some((pin) => !pin.previousYear && simultaneous.includes(pin.courseCode) &&
          (pin.sectionCode === start || pin.sectionCode === "Y"));
        if (together) return result("on-track");
        if (simultaneous.some((code) => Object.hasOwn(earlier, code))) return result("review", [node.text]);
        return gap(node.text, [...simultaneous]);
      }
      if (lacksCourseLevel(node.text, projected)) return gap(node.text);
      if (node.condition === "permission" && context.permissions.has(course.code)) return result("met");
      if (node.condition === "gpa") return checkGpa(node.text, context.cumulativeGpa);
      const evidence = node.courseEvidence;
      if (evidence && "completed" in evidence && evidence.completed.some((code) => Object.hasOwn(completed, code))) {
        return result("met");
      }
      // Transcript entries have no year. Only a current fall plan before a
      // winter course proves the timing, and the separate grade still applies.
      if (evidence && "sameYear" in evidence && course.sectionCode === "S" && !Object.hasOwn(completed, evidence.sameYear) &&
          context.planned.some((pin) => !pin.previousYear && pin.sectionCode === "F" && pin.courseCode === evidence.sameYear)) {
        return result("on-track");
      }
      const limit = node.text.match(ENROLMENT_LIMIT);
      if (limit) {
        const total = creditsFor(Object.keys(completed), weights);
        if (total > Number(limit[1])) return result("missing", [node.text]);
        if (historyComplete && total < Number(limit[1])) return result("met");
        return result("review", [node.text]);
      }
      const status = descriptionStatus(node.text, projected, course, graph);
      if (status === "unmet") return gap(node.text);
      if (status === "met") {
        return result(descriptionStatus(node.text, completed, course, graph) === "met" ? "met" : "on-track");
      }
      return result("review", [node.text]);
    }

    if (node.type === "course") {
      const { code, minGrade } = node;
      if (node.whenUsing) {
        const route = node.whenUsing;
        const choices = route.concurrent ? throughStart : earlier;
        const uses = Object.hasOwn(choices, route.code);
        const alternative = route.other.some((other) => Object.hasOwn(choices, other));
        if (historyComplete && !uses && alternative) return result("none-listed");
        if ((!historyComplete || !uses || alternative) && !Object.hasOwn(completed, code)) {
          return result("review", [route.text]);
        }
      }
      const mark = minGrade === undefined ? code : `${code} with at least ${minGrade}%`;
      if (!Object.hasOwn(projected, code)) {
        return gap(`${mark} ${when} ${course.code}`, [code]);
      }
      const status = evaluateReq(node, projected, weights);
      if (status === "unknown") return result("grade-pending", [`Check whether ${code} meets the ${minGrade}% minimum`]);
      if (status === "unmet") {
        return result("missing", [`${code} needs at least ${minGrade}% (recorded ${projected[code]}%)`]);
      }
      return result(Object.hasOwn(completed, code) ? "met" : "on-track");
    }

    if (node.type === "credits") {
      const amount = matchCredits(node.raw);
      const status = evaluateReq(node, projected, weights);
      // An incomplete transcript can hide an excess, but cannot undo a known excess.
      if (amount?.max !== undefined && !historyComplete) {
        const earned = creditProgress(node, Object.keys(projected), weights, undefined, projected)?.earned;
        if (earned != null && earned > amount.max) return result("missing", [node.raw]);
        return result("review", [`Confirm your completed credits to check the limit of ${amount.max} credits`]);
      }
      if (status === "unmet") return gap(node.raw);
      if (status === "unknown") {
        // A mark alone cannot establish that a transfer counts.
        if (amount?.minGrade !== undefined && Object.values(projected).includes(null)) {
          const best = Object.fromEntries(Object.entries(projected).map(([code, grade]) => [code, grade ?? 100]));
          if (evaluateReq(node, best, weights) === "met") return result("grade-pending", [node.raw]);
        }
        return result("review", [node.raw]);
      }
      return result(evaluateReq(node, completed, weights) === "met" ? "met" : "on-track");
    }

    if (node.type === "or") {
      const companion = companionOption(node.children);
      if (companion) return check(companion, true);
      // Express a common grade and deadline once for a list of alternatives.
      if (node.children.length > 1 && node.children.every(isCourseNode)) {
        const grade = node.children[0]!.minGrade;
        if (node.children.every((child) => !child.timing && child.minGrade === grade && !Object.hasOwn(projected, child.code))) {
          const mark = grade === undefined ? "" : ` with at least ${grade}%`;
          const options = node.children.map((child) => child.code);
          return gap(`one of ${options.join(", ")}${mark} ${when} ${course.code}`, options);
        }
      }
    }
    const children = node.children.map((child) => check(child, concurrent));
    if (node.type === "or") return combine(children, 1);
    if (node.type === "and") {
      const all = combine(children);
      if (node.minAverage === undefined || all.status === "missing" || all.status === "review") return all;
      const status = evaluateReq(node, projected, weights);
      if (status === "met") return all;
      const reason = `An average of at least ${node.minAverage}% across ${collectCourseCodes(node).join(" and ")}`;
      return result(status === "unknown" ? "grade-pending" : "missing", [reason]);
    }
    if (node.credits === undefined) return combine(children, node.n);

    // A weighted list can require more than n courses. Keep its grouping and
    // "besides" allocation intact for both the transcript and the plan.
    const status = evaluateReq(node, projected, weights);
    if (status === "met") return result(evaluateReq(node, completed, weights) === "met" ? "met" : "on-track");
    const reason = `${groupLabel(node)} ${collectCourseCodes(node).join(", ")}`;
    const options = children.flatMap((child) => child.options);
    if (status === "unmet") {
      if (!node.additional && !options.length) return result("missing", [reason]);
      return gap(reason, options);
    }
    return result(children.some((child) => child.status === "grade-pending") ? "grade-pending" : "review", [reason], options);
  }

  return (root: ReqNode | null, kind: RequisiteKind, faculty: string) => {
    if (kind === "recprep" && root) root = preparationEvidence(root, graph, course.code, Object.keys(earlier));
    const node = root && forFaculty(root, faculty);
    return node ? check(node, kind === "coreq") : result("none-listed");
  };
}

export function evaluateRule(
  node: ReqNode | null,
  kind: RequisiteKind,
  course: Course,
  graph: RequisiteGraph,
  context: EligibilityContext,
): RuleResult {
  const check = checker(course, graph, context);
  return consensus(audiences(context, node).map((faculty) => check(node, kind, faculty)));
}

export function evaluateEligibility(
  course: Course,
  graph: RequisiteGraph,
  context: EligibilityContext,
): EligibilityResult {
  const { prereq, coreq, sourceAvailable } = courseRequirements(course, graph);
  const check = checker(course, graph, context);
  function evaluate(parsed: ParsedRequisite, kind: RequisiteKind, faculty: string) {
    if (!sourceAvailable) return result("review", [`Requirements are unavailable for ${course.code}.`]);
    if (!parsed.root && parsed.confidence !== "full") {
      return result("review", parsed.notes.length ? parsed.notes : [`Check the calendar entry for ${course.code}.`]);
    }
    return check(parsed.root, kind, faculty);
  }

  // Compare whole outcomes. A student can't mix one faculty's prerequisites with another's corequisites.
  const outcomes = audiences(context, prereq.root, coreq.root).map((faculty) => {
    const prior = evaluate(prereq, "prereq", faculty);
    const companion = evaluate(coreq, "coreq", faculty);
    return { ...combine([prior, companion]), prereq: prior, coreq: companion };
  });
  return {
    ...consensus(outcomes),
    prereq: consensus(outcomes.map((outcome) => outcome.prereq)),
    coreq: consensus(outcomes.map((outcome) => outcome.coreq)),
  };
}

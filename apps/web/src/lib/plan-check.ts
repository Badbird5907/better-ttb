import { passedCourses } from "@/lib/passed-courses";
import type { Course } from "@better-ttb/shared";

import { evaluateEligibility } from "./requisites/eligibility";
import type { EligibilityContext, EligibilityStatus } from "./requisites/eligibility-types";
import { isRuledOutForSection, type RequisiteGraph } from "./requisites/graph";
import { createScheduleFitFilter } from "./schedule-fit";
import type { PlanSelectedSection } from "./timetable";

interface PlanIssue {
  label: string;
  status: EligibilityStatus;
  reasons: string[];
  options: Course[];
}

export interface PlanCheck {
  pin: EligibilityContext["planned"][number];
  course: Course | undefined;
  status: EligibilityStatus;
  issues: PlanIssue[];
}

function needsAttention(status: EligibilityStatus): boolean {
  return status === "missing" || status === "review" || status === "grade-pending";
}

/** Check the saved plan across both terms, including pins with no chosen sections. */
export function checkPlan(
  graph: RequisiteGraph,
  context: EligibilityContext,
  selected: readonly PlanSelectedSection[],
): PlanCheck[] {
  const fits = createScheduleFitFilter(selected);
  const planned = new Map(context.planned.map((pin) => [pin.courseCode, pin.sectionCode]));
  const completed = passedCourses(context.completed);
  const counted = new Set([...Object.keys(completed), ...planned.keys()]);

  // The exclusion helper takes one term per code. A second pin for the
  // same course must not hide an earlier or overlapping offering.
  const otherPins = context.planned.filter((pin) => planned.get(pin.courseCode) !== pin.sectionCode);
  function ruledOut(course: Course, others: ReadonlySet<string>): boolean {
    const peers = new Map([...planned].filter(([code]) => others.has(code)));
    if (isRuledOutForSection(graph, course, others, peers, completed)) return true;
    return otherPins.some(({ courseCode, sectionCode }) =>
      others.has(courseCode) &&
      isRuledOutForSection(graph, course, others, new Map(peers).set(courseCode, sectionCode), completed),
    );
  }

  function optionsFor(target: Course, kind: "prereq" | "coreq", codes: string[]): Course[] {
    const options: Course[] = [];
    for (const code of new Set(codes)) {
      if (counted.has(code)) continue;
      for (const course of graph.nodes.get(code)?.offerings ?? []) {
        if (!fits(course) || ruledOut(course, counted)) continue;
        if (needsAttention(evaluateEligibility(course, graph, context).status)) continue;

        // Try this exact offering as a pin. Only the engine knows whether the
        // applicable path allows concurrent study or needs an earlier pass.
        const trial = evaluateEligibility(target, graph, {
          ...context,
          planned: [...context.planned, { courseCode: code, sectionCode: course.sectionCode }],
        });
        if (trial[kind].status !== "on-track") continue;
        options.push(course);
        break;
      }
      if (options.length === 3) break;
    }
    return options;
  }

  return context.planned.map((pin) => {
    const course = graph.nodes.get(pin.courseCode)?.offerings.find(
      (offering) => offering.sectionCode === pin.sectionCode,
    );
    const issues: PlanIssue[] = [];
    if (!course || course.cancelInd === "Y") {
      issues.push({
        label: "Offering",
        status: "review",
        reasons: [course ? "This offering was cancelled." : "This offering is missing from the timetable."],
        options: [],
      });
      return { pin, course, status: "review", issues };
    }

    const result = evaluateEligibility(course, graph, context);
    for (const kind of ["prereq", "coreq"] as const) {
      const rule = result[kind];
      if (!needsAttention(rule.status)) continue;
      issues.push({
        label: kind === "prereq" ? "Prerequisites" : "Corequisites",
        status: rule.status,
        reasons: rule.reasons.length ? rule.reasons : result.reasons,
        options: optionsFor(course, kind, rule.options),
      });
    }
    if (!issues.length && needsAttention(result.status)) {
      issues.push({ label: "Requirements", status: result.status, reasons: result.reasons, options: [] });
    }

    // A pinned course is the candidate here. It cannot exclude itself.
    const others = new Set(counted);
    others.delete(course.code);
    if (ruledOut(course, others)) {
      const conflicts = [...others].filter((code) => ruledOut(course, new Set([code])));
      issues.push({
        label: "Exclusions",
        status: "review",
        reasons: [conflicts.length
          ? `Check whether you can count credit with ${conflicts.join(", ")}.`
          : "Check the credit limits against your completed and pinned courses."],
        options: [],
      });
    }
    return { pin, course, status: result.status, issues };
  });
}

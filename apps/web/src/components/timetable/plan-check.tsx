import * as React from "react";

import { SECTION_LABELS } from "@/components/course/rule-view";
import { checkPlan } from "@/lib/plan-check";
import type { RequisiteGraph } from "@/lib/requisites/graph";
import { eligibilityLabel, useEligibilityContext } from "@/lib/requisites/use-eligibility";
import { courseKey, pinnedKey, type PlanSelectedSection } from "@/lib/timetable";
import { cn } from "@/lib/utils";

const courseLink =
  "min-h-8 rounded-sm font-medium text-foreground underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring";

export function PlanRequirements({
  graph,
  selected,
  onOpenCourse,
}: {
  graph: RequisiteGraph;
  selected: readonly PlanSelectedSection[];
  onOpenCourse: (key: string) => void;
}) {
  const context = useEligibilityContext();
  const checks = React.useMemo(() => checkPlan(graph, context, selected), [graph, context, selected]);
  if (checks.length === 0) return null;

  const flagged = checks.filter(({ issues }) => issues.length);
  const missing = flagged.filter(({ issues }) => issues.some(({ status }) => status === "missing"));
  const review = flagged.filter((check) => !missing.includes(check));
  const rows = flagged.length ? [...missing, ...review] : checks;

  return (
    <details className="text-sm">
      <summary className="w-fit cursor-pointer rounded-sm py-1 font-medium focus-visible:ring-2 focus-visible:ring-ring">
        Plan requirements{" "}
        <span className={cn(
          "ml-1 text-xs font-normal",
          missing.length ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground",
        )}>
          {flagged.length
            ? `${flagged.length} of ${checks.length} to check`
            : context.historyComplete ? "No issues found" : "History unconfirmed"}
        </span>
      </summary>
      <div className="mt-1 space-y-2 rounded-md border px-3 py-2 text-xs text-muted-foreground">
        <p>
          Checks Fall, Winter and full-year courses in your saved plan.
          {" "}You still need to pass planned courses and meet any minimum grades.
          {!context.historyComplete && " Your history is unconfirmed. Open a course to review your settings."}
        </p>
        <ul className="divide-y">
          {rows.map(({ pin, course, status, issues }) => (
            <li key={pinnedKey(pin)} className="space-y-1 py-2 last:pb-0">
              {course ? (
                <button type="button" className={courseLink} onClick={() => onOpenCourse(courseKey(course))}>
                  {course.code} · {SECTION_LABELS[course.sectionCode]}
                </button>
              ) : (
                <span className="font-medium text-foreground">
                  {pin.courseCode} · {SECTION_LABELS[pin.sectionCode]}
                </span>
              )}
              {issues.length === 0 && <span className="ml-2">{eligibilityLabel(status)}</span>}
              {issues.map(({ label, status, reasons, options }) => (
                <div key={label} className="space-y-1 [overflow-wrap:anywhere]">
                  <p>
                    <span className={cn("font-medium", status === "missing" && "text-amber-700 dark:text-amber-400")}>
                      {label} · {eligibilityLabel(status)}
                    </span>
                    {reasons.length > 0 && ` — ${reasons.join(" · ")}`}
                  </p>
                  {options.length > 0 && (
                    <div className="flex flex-wrap items-center gap-x-3">
                      <span>Options that fit your chosen sections</span>
                      {options.map((option) => (
                        <button
                          key={courseKey(option)}
                          type="button"
                          className={courseLink}
                          onClick={() => onOpenCourse(courseKey(option))}
                        >
                          {option.code} · {SECTION_LABELS[option.sectionCode]}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

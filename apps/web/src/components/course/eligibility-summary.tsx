import type { EligibilityStatus } from "@/lib/requisites/eligibility-types";
import { eligibilityLabel } from "@/lib/requisites/use-eligibility";
import { cn } from "@/lib/utils";
import type { CourseCheck } from "./rule-view";

const tones: Record<EligibilityStatus, string> = {
  met: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300",
  "on-track": "bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-200",
  "grade-pending": "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200",
  review: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200",
  missing: "bg-destructive/10 text-destructive",
  "none-listed": "bg-muted text-muted-foreground",
};

export function StatusBadge({ status }: { status: EligibilityStatus }) {
  return (
    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium", tones[status])}>
      {eligibilityLabel(status)}
    </span>
  );
}

export function EligibilitySummary({ check }: { check: CourseCheck }) {
  const { result, requirements } = check;
  const reasons = new Set([...result.reasons, ...result.prereq.reasons, ...result.coreq.reasons]);
  return (
    <div className="ph-no-capture ph-mask space-y-1.5 text-sm [overflow-wrap:anywhere]" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">Prerequisites and corequisites</h3>
        <StatusBadge status={result.status} />
      </div>
      {!requirements.sourceAvailable && reasons.size === 0 && (
        <p>Requirements are unavailable for this offering. Check the calendar.</p>
      )}
      {reasons.size > 0 && (
        <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
          {[...reasons].map((reason) => <li key={reason}>{reason}</li>)}
        </ul>
      )}
      {result.status === "on-track" && (
        <p className="text-xs text-muted-foreground">This assumes you pass the courses in your plan.</p>
      )}
    </div>
  );
}

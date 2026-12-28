import { Check, ExternalLink } from "lucide-react";
import * as React from "react";

import {
  BREADTH_CATEGORIES,
  BREADTH_NAMES,
  BREADTH_RULES_URL,
  BREADTH_TOTAL,
  breadthContribution,
  breadthOf,
  helpfulCategories,
  type BreadthCategory,
} from "@/lib/degree/breadth";
import { cn } from "@/lib/utils";
import { useBreadthStore } from "@/stores/breadth";
import { useCompletedCoursesStore } from "@/stores/completed-courses";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Panel, panelDomId } from "./panel";
import { formatCredits, ProgressBar } from "./program-meta";
import { useBreadth, type BreadthState } from "./use-breadth";

const PANEL_ID = "breadth";

export function BreadthPanel({
  onOpenCourse,
}: {
  onOpenCourse: (code: string) => void;
}): React.ReactElement | null {
  const breadth = useBreadth();

  if (!breadth) {
    return null;
  }

  const { progress, projected } = breadth;
  const done = BREADTH_TOTAL - progress.missing;
  const pending = progress.missing - projected.missing;

  return (
    <Panel
      id={PANEL_ID}
      title="Breadth requirement"
      summary={
        progress.missing === 0 ? (
          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
            <Check className="size-3.5" />
            Done
          </span>
        ) : (
          <>
            {formatCredits(done)} / {formatCredits(BREADTH_TOTAL)} credits
            {pending > 0 && ` · +${formatCredits(pending)} in progress`}
          </>
        )
      }
    >
      <p className="mb-3 text-xs text-muted-foreground">
        {nextStep(breadth)}{" "}
        <a
          href={BREADTH_RULES_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 whitespace-nowrap underline underline-offset-2 hover:text-foreground"
        >
          Calendar
          <ExternalLink className="size-3" />
        </a>
      </p>

      <ul className="space-y-3">
        {BREADTH_CATEGORIES.map((category) => (
          <CategoryRow
            key={category}
            category={category}
            breadth={breadth}
            onOpenCourse={onOpenCourse}
          />
        ))}
      </ul>

      <ManualBreadthCourses breadth={breadth} />
    </Panel>
  );
}

/** What is left, or the rule itself when nothing has been counted yet. */
function nextStep({ progress, projected }: BreadthState): string {
  if (progress.missing === 0) {
    return "You've met it.";
  }

  if (projected.missing === 0) {
    return "You'll meet it once you finish your pinned courses.";
  }

  if (projected.missing === BREADTH_TOTAL) {
    return "Every Arts & Science degree needs 1.0 credit in four of these five categories, or 1.0 in three and 0.5 in the other two.";
  }

  const helpful = helpfulCategories(projected.credits);
  const list =
    helpful.length > 1
      ? `${helpful.slice(0, -1).join(", ")} or ${helpful.at(-1)}`
      : String(helpful[0]);

  return `${formatCredits(projected.missing)} more from ${
    helpful.length > 1 ? "categories" : "category"
  } ${list}${projected.missing < progress.missing ? ", after your pinned courses" : ""}.`;
}

function CategoryRow({
  category,
  breadth: { progress, projected, codes, index },
  onOpenCourse,
}: {
  category: BreadthCategory;
  breadth: BreadthState;
  onOpenCourse: (code: string) => void;
}): React.ReactElement {
  const completed = useCompletedCoursesStore((state) => state.courses);
  const assignments = useBreadthStore((state) => state.assignments);
  const credits = projected.credits[category];
  const counted = codes.filter((code) =>
    breadthContribution(code, breadthOf(code, index, assignments) ?? []).some(
      ([entry]) => entry === category,
    ),
  );

  return (
    <li className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-baseline gap-x-2">
      <span className="text-xs text-muted-foreground tabular-nums">{category}</span>
      <span className="text-sm">{BREADTH_NAMES[category]}</span>
      <span
        className={cn(
          "text-xs tabular-nums",
          credits >= 1 ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {formatCredits(credits)}
        <span className="sr-only"> credits</span>
      </span>
      <div className="col-start-2 col-end-4 mt-1.5">
        <ProgressBar
          label={BREADTH_NAMES[category]}
          percent={progress.credits[category] * 100}
          projectedPercent={credits * 100}
        />
        {counted.length > 0 && (
          <p className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-1 font-mono text-[11px] text-muted-foreground">
            {counted.map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => onOpenCourse(code)}
                disabled={!index.listed.has(code)}
                className="rounded-[3px] enabled:hover:text-foreground enabled:hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                {code}
                {!(code in completed) && (
                  <span className="font-sans"> in progress</span>
                )}
              </button>
            ))}
          </p>
        )}
      </div>
    </li>
  );
}

/** Courses with conflicting offerings or no timetable entry. */
function ManualBreadthCourses({
  breadth: { codes, index },
}: {
  breadth: BreadthState;
}): React.ReactElement | null {
  const assignments = useBreadthStore((state) => state.assignments);
  const assign = useBreadthStore((state) => state.assign);
  const manualCodes = codes.filter((code) => !index.listed.has(code));

  if (manualCodes.length === 0) {
    return null;
  }

  return (
    <div className="mt-4 border-t pt-3">
      <p className="text-xs text-muted-foreground">
        Check the breadth category for each course against the calendar.
      </p>
      <ul className="mt-2 space-y-1.5">
        {manualCodes.map((code) => (
          <li key={code} className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex-1 basis-32 text-xs">
              <span className="font-mono">{code}</span>
              <p className="text-muted-foreground">
                {index.weights?.has(code)
                  ? "Offerings have different categories. Choose the one you took."
                  : assignments[code] === undefined && breadthOf(code, index, assignments)
                    ? "Missing from this year’s timetable. Suggested from similar courses."
                    : "Missing from this year’s timetable."}
              </p>
            </div>
            <Select
              value={(
                assignments[code] ??
                breadthOf(code, index, assignments)?.[0] ??
                ""
              ).toString()}
              onValueChange={(value) =>
                assign(code, Number(value) as BreadthCategory | 0)
              }
            >
              <SelectTrigger
                size="sm"
                aria-label={`Breadth category for ${code}`}
                className="w-56 min-w-0 text-xs"
              >
                <SelectValue placeholder="Choose a category" />
              </SelectTrigger>
              <SelectContent position="popper" align="end">
                {BREADTH_CATEGORIES.map((category) => (
                  <SelectItem key={category} value={String(category)} className="text-xs">
                    {category}. {BREADTH_NAMES[category]}
                  </SelectItem>
                ))}
                <SelectItem value="0" className="text-xs">
                  No category
                </SelectItem>
              </SelectContent>
            </Select>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Jumps to the panel from the summary at the top of the page. */
export function BreadthJumpChip({
  className,
}: {
  className?: string;
}): React.ReactElement | null {
  const breadth = useBreadth();

  if (!breadth) {
    return null;
  }

  const percent = Math.round(
    ((BREADTH_TOTAL - breadth.progress.missing) / BREADTH_TOTAL) * 100,
  );

  return (
    <button
      type="button"
      onClick={() =>
        document
          .getElementById(panelDomId(PANEL_ID))
          ?.scrollIntoView({ behavior: "smooth", block: "start" })
      }
      className={className}
    >
      <span>Breadth</span>
      <span className="font-medium text-muted-foreground tabular-nums">{percent}%</span>
    </button>
  );
}

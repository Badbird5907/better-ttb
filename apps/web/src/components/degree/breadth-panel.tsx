import { courseCreditWeight } from "@better-ttb/shared";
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
  usualBreadth,
  type BreadthCategory,
  type BreadthIndex,
} from "@/lib/degree/breadth";
import { cn } from "@/lib/utils";
import { useBreadthStore } from "@/stores/breadth";
import { usePassedCourses } from "@/lib/use-passed-courses";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { jumpTo, Panel, panelDomId } from "./panel";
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
        progress.isMet ? (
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
  if (progress.isMet) {
    return "You've met it.";
  }

  if (progress.missing === 0) {
    return "You've met it if the suggested categories below are right.";
  }

  if (projected.missing === 0) {
    return projected.isMet
      ? "You'll meet it once you finish your pinned courses."
      : "You'll meet it once you finish your pinned courses, if the suggested categories below are right.";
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
  const completed = usePassedCourses();
  const assignments = useBreadthStore((state) => state.assignments);
  const credits = projected.credits[category];
  const counted = codes.filter((code) =>
    breadthContribution(
      code,
      breadthOf(code, index, assignments) ?? [],
      index.weights?.get(code),
    ).some(([entry]) => entry === category),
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
                disabled={!index.listed.has(code) && !index.weights?.has(code)}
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

/** Courses the timetable can't settle, or lists only this year's category for. */
function ManualBreadthCourses({
  breadth: { codes, index },
}: {
  breadth: BreadthState;
}): React.ReactElement | null {
  const completed = usePassedCourses();
  // A pinned course is this year's, so its category is already the right one.
  const manualCodes = codes.filter(
    (code) =>
      !index.listed.has(code) || (index.changeable?.has(code) && code in completed),
  );

  if (manualCodes.length === 0) {
    return null;
  }

  // Grouped so a long history states each reason once, not once per course.
  const groups = new Map<string, string[]>();
  for (const code of manualCodes) {
    const reason = manualReason(code, index);
    groups.set(reason, [...(groups.get(reason) ?? []), code]);
  }

  return (
    <div className="mt-4 space-y-3 border-t pt-3">
      <h3 className="text-xs font-semibold">Check these against the calendar</h3>
      {[...groups].map(([reason, group]) => (
        <div key={reason}>
          <p className="text-xs text-muted-foreground">{reason}</p>
          <ul className="mt-1.5 space-y-1.5">
            {group.map((code) => (
              <ManualBreadthCourse key={code} code={code} index={index} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function ManualBreadthCourse({
  code,
  index,
}: {
  code: string;
  index: BreadthIndex;
}): React.ReactElement {
  const assignments = useBreadthStore((state) => state.assignments);
  const assign = useBreadthStore((state) => state.assign);
  const isAnswered = assignments[code] !== undefined;
  const suggested = isAnswered ? undefined : usualBreadth(code, index);
  // A suggestion isn't an answer, so it stays a placeholder until it's chosen.
  const [first, second] =
    (suggested ? undefined : breadthOf(code, index, assignments)) ?? [];
  const weight = index.weights?.get(code) ?? courseCreditWeight(code);

  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <span className="font-mono text-xs">{code}</span>
      <div className="flex w-56 max-w-full min-w-0 flex-col gap-1.5">
        <Select
          value={first ? String(first) : assignments[code] === 0 ? "0" : ""}
          onValueChange={(value) => {
            const category = Number(value) as BreadthCategory | 0;
            assign(
              code,
              category && second && second !== category ? [category, second] : category,
            );
          }}
        >
          <SelectTrigger
            size="sm"
            aria-label={`Breadth category for ${code}`}
            className="w-full min-w-0 text-xs"
          >
            <SelectValue
              placeholder={
                suggested
                  ? `Suggested: ${suggested}. ${BREADTH_NAMES[suggested]}`
                  : "Choose a category"
              }
            />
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
        {weight === 1 && first && (
          <Select
            value={String(second ?? 0)}
            onValueChange={(value) => {
              const category = Number(value) as BreadthCategory | 0;
              assign(code, category ? [first, category] : first);
            }}
          >
            <SelectTrigger
              size="sm"
              aria-label={`Second breadth category for ${code}`}
              className="w-full min-w-0 text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper" align="end">
              <SelectItem value="0" className="text-xs">
                All 1.0 credit in category {first}
              </SelectItem>
              {BREADTH_CATEGORIES.filter((category) => category !== first).map(
                (category) => (
                  <SelectItem key={category} value={String(category)} className="text-xs">
                    Half in {category}. {BREADTH_NAMES[category]}
                  </SelectItem>
                ),
              )}
            </SelectContent>
          </Select>
        )}
      </div>
    </li>
  );
}

/**
 * Why the student is asked about a course. It must not depend on their answer,
 * or answering would move the row to another group and drop keyboard focus.
 */
function manualReason(code: string, index: BreadthIndex): string {
  const either = index.eitherOr?.get(code);

  if (either) {
    return `Listed under categories ${either.join(" and ")}. A half credit counts toward only one, so choose which.`;
  }

  const listed = index.listed.get(code);
  if (listed) {
    return listed.length
      ? "Using this year’s category. Change it if yours was different."
      : "No Arts & Science category listed. Check the calendar for the year you took it.";
  }

  if (index.weights?.has(code)) {
    return "Offerings have different categories. Choose the one you took.";
  }

  return usualBreadth(code, index)
    ? "Missing from this year’s timetable. Suggestions come from similar courses."
    : "Missing from this year’s timetable.";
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

  const { missing, isMet } = breadth.progress;
  // Suggested categories alone don't finish it.
  const percent = Math.min(
    Math.round(((BREADTH_TOTAL - missing) / BREADTH_TOTAL) * 100),
    isMet ? 100 : 99,
  );

  return (
    <button
      type="button"
      onClick={() => jumpTo(panelDomId(PANEL_ID))}
      className={className}
    >
      <span>Breadth</span>
      <span className="font-medium text-muted-foreground tabular-nums">{percent}%</span>
    </button>
  );
}

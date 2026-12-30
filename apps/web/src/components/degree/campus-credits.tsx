import * as React from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { BreadthCategory } from "@/lib/degree/breadth";
import {
  campusAssignmentKey,
  campusProgress,
  type UnsettledCourse,
} from "@/lib/degree/campus-credits";
import type { CreditCampus } from "@/lib/search";
import { usePassedCourses } from "@/lib/use-passed-courses";
import { useBreadthStore } from "@/stores/breadth";
import { useCatalogStore } from "@/stores/catalog";
import { FACULTY_LABELS } from "@/stores/term";
import { jumpTo, Panel, panelDomId } from "./panel";
import { formatCredits, ProgressBar } from "./program-meta";

const TITLES = { ERIN: "UTM distribution", SCAR: "UTSC breadth" } as const;

const panelId = (faculty: CreditCampus) => `credits-${faculty}`;

/** Undefined until the timetable loads: it decides which courses need the calendar fallback. */
function useCampusProgress(faculty: CreditCampus) {
  const courses = useCatalogStore(s => s.catalog?.courses);
  const completed = usePassedCourses();
  const assignments = useBreadthStore(s => s.assignments);
  return React.useMemo(() => {
    if (!courses) return undefined;
    const progress = campusProgress(faculty, courses, Object.keys(completed), assignments);
    const full = progress.rows.filter(({ credits }) => credits >= progress.target).length;
    return { ...progress, summary: `${full}/${progress.rows.length}` };
  }, [faculty, courses, completed, assignments]);
}

export function CampusCredits({ faculty }: { faculty: CreditCampus }) {
  const progress = useCampusProgress(faculty);
  if (!progress) return null;

  const campus = FACULTY_LABELS[faculty];
  const { rows, target, unsettled, unassigned, uncounted } = progress;
  return (
    <Panel
      id={panelId(faculty)}
      title={TITLES[faculty]}
      summary={`${progress.summary} categories met${unassigned.length ? ` · ${unassigned.length} not counted yet` : ""}`}
    >
      <p className="mb-3 text-xs text-muted-foreground">
        Estimate from completed courses and current {campus} categories. Check your degree rules in the{" "}
        <a
          className="underline underline-offset-2 hover:text-foreground"
          target="_blank"
          rel="noreferrer"
          href={`https://${campus.toLowerCase()}.calendar.utoronto.ca/`}
        >
          {campus} calendar
        </a>.
      </p>
      <ul className="space-y-3">
        {rows.map(({ label, credits, codes }) => (
          <li key={label} className="text-sm">
            <div className="flex items-baseline justify-between gap-2">
              <span>{label}</span>
              <span className="shrink-0 text-xs tabular-nums">{formatCredits(credits)} / {formatCredits(target)} cr</span>
            </div>
            <ProgressBar className="mt-1.5" label={label} percent={credits / target * 100} />
            {!!codes.length && <p className="mt-1.5 font-mono text-[11px] text-muted-foreground">{codes.join(", ")}</p>}
          </li>
        ))}
      </ul>
      {!!unsettled.length && (
        <div className="mt-4 border-t pt-3">
          <h3 className="text-xs font-semibold">Check these against the calendar</h3>
          <ul className="mt-2 space-y-2">
            {unsettled.map(course => <CategoryChoice key={course.code} faculty={faculty} course={course} />)}
          </ul>
        </div>
      )}
      {!!uncounted.length && (
        <p className="mt-3 text-xs text-muted-foreground">No category credit: {uncounted.join(", ")}</p>
      )}
    </Panel>
  );
}

function CategoryChoice({ faculty, course }: { faculty: CreditCampus; course: UnsettledCourse }) {
  const assign = useBreadthStore(s => s.assign);
  const reasonId = React.useId();
  const { code, reason, options, assigned } = course;
  const campus = FACULTY_LABELS[faculty];
  const reasons: Record<UnsettledCourse["reason"], string> = {
    several: "Listed in more than one category. Counts toward one.",
    offerings: "Offerings have different categories. Choose the one you took.",
    unlisted: `No ${campus} category listed.`,
    missing: course.calendarLabel
      ? `Using your choice. The current calendar lists ${course.calendarLabel}.`
      : "Missing from this year’s timetable.",
  };
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <div className="flex-1 basis-40 text-xs">
        <span className="font-mono">{code}</span>
        <p id={reasonId} className="text-muted-foreground">{reasons[reason]}</p>
      </div>
      <Select
        value={assigned?.toString() ?? ""}
        onValueChange={value => assign(campusAssignmentKey(faculty, code), Number(value) as BreadthCategory | 0)}
      >
        <SelectTrigger
          size="sm"
          aria-label={`${campus} category for ${code}`}
          aria-describedby={reasonId}
          className="w-56 max-w-full min-w-0 text-xs"
        >
          <SelectValue placeholder="Choose a category" />
        </SelectTrigger>
        <SelectContent position="popper" align="end">
          {options.map(({ category, label }) => (
            <SelectItem key={category} value={String(category)} className="text-xs">{label}</SelectItem>
          ))}
          <SelectItem value="0" className="text-xs">No category</SelectItem>
        </SelectContent>
      </Select>
    </li>
  );
}

/** Jumps to the panel from the summary at the top of the page. */
export function CampusJumpChip({ faculty, className }: { faculty: CreditCampus; className?: string }) {
  const progress = useCampusProgress(faculty);
  if (!progress) return null;

  return (
    <button type="button" className={className} onClick={() => jumpTo(panelDomId(panelId(faculty)))}>
      <span>{TITLES[faculty]}</span>
      <span className="font-medium text-muted-foreground tabular-nums">
        {progress.summary}<span className="sr-only"> categories met</span>
      </span>
    </button>
  );
}

import type { DegreeProgram, SectionCode } from "@better-ttb/shared";
import { ChevronDown, ChevronRight, Pin } from "lucide-react";
import * as React from "react";

import type { BreadthIndex } from "@/lib/degree/breadth";
import {
  FULL_LOAD,
  isFullYear,
  pinnedInTerm,
  planningTerms,
  suggestCourses,
  type PlanningTerm,
  type SuggestedPick,
  type Suggestion,
} from "@/lib/degree/suggestions";
import type { EligibilityContext } from "@/lib/requisites/eligibility-types";
import type { RequisiteGraph } from "@/lib/requisites/graph";
import { eligibilityLabel, useEligibilityContext } from "@/lib/requisites/use-eligibility";
import { TERM_LABELS } from "@/lib/term";
import { useCoursesByKey } from "@/lib/use-active-plan";
import { cn } from "@/lib/utils";
import { useBreadthStore } from "@/stores/breadth";
import { NO_OVERRIDES, useDegreePlanStore } from "@/stores/degree";
import { usePlanStore } from "@/stores/plan";
import { useTermStore } from "@/stores/term";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Panel } from "./panel";
import { useBreadthIndex } from "./use-breadth";

/** How many ways to fill the same requirement are worth listing. */
const MAX_ALTERNATIVES = 8;

/** Suggested courses for the term the app is on and the one after it. */
export function NextCoursesPanel({
  programs,
  graph,
  onOpenCourse,
}: {
  programs: readonly DegreeProgram[];
  graph: RequisiteGraph | null;
  onOpenCourse: (code: string, sectionCode?: SectionCode) => void;
}): React.ReactElement {
  const breadthIndex = useBreadthIndex();

  return (
    <Panel id="next-courses" title="What to take next">
      {graph && breadthIndex ? (
        <Terms
          programs={programs}
          graph={graph}
          breadthIndex={breadthIndex}
          onOpenCourse={onOpenCourse}
        />
      ) : (
        <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2" aria-hidden>
          {[0, 1].map((column) => (
            <div key={column} className="space-y-4">
              {Array.from({ length: FULL_LOAD }, (_, row) => (
                <Skeleton key={row} className="h-10 w-full" />
              ))}
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

function Terms({
  programs,
  graph,
  breadthIndex,
  onOpenCourse,
}: {
  programs: readonly DegreeProgram[];
  graph: RequisiteGraph;
  breadthIndex: BreadthIndex;
  onOpenCourse: (code: string, sectionCode?: SectionCode) => void;
}): React.ReactElement {
  const term = useTermStore((state) => state.term);
  const context = useEligibilityContext();
  const overrides = useDegreePlanStore((state) => state.manualOverrides);
  const breadthAssignments = useBreadthStore((state) => state.assignments);
  const [current, next] = planningTerms(term);

  // Ranking takes a moment with several programs. Deferring it lets a click on
  // Pin show straight away.
  const input = React.useDeferredValue(
    React.useMemo(
      () => ({
        graph,
        breadthIndex,
        breadthAssignments,
        ...context,
        pinned: context.planned,
        programs: programs.map((program) => ({
          program,
          overrides: new Set(overrides[program.id] ?? NO_OVERRIDES),
        })),
      }),
      [breadthAssignments, breadthIndex, context, graph, overrides, programs],
    ),
  );
  const [currentPicks, continuing, nextPicks] = React.useMemo(() => {
    const [first, second] = planningTerms(term);
    const room = (target: PlanningTerm) =>
      Math.max(0, FULL_LOAD - pinnedInTerm(input.pinned, target).length);
    // A full-year course suggested for the fall takes a place in the winter too.
    const picks = suggestCourses({
      ...input,
      target: first,
      count: room(first),
      fullYearCount: room(second),
    });
    const fullYear = second.published ? picks.filter(isFullYear) : [];

    return [
      picks,
      fullYear,
      suggestCourses({
        ...input,
        target: second,
        count: room(second) - fullYear.length,
        assumed: picks.map((pick) => pick.code),
      }),
    ];
  }, [input, term]);

  return (
    <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
      <TermColumn
        target={current}
        pinned={pinnedInTerm(context.planned, current)}
        picks={currentPicks}
        note="In order of what your programs need most."
        onOpenCourse={onOpenCourse}
      />
      <TermColumn
        target={next}
        pinned={pinnedInTerm(context.planned, next)}
        continuing={continuing}
        picks={nextPicks}
        note={
          next.published
            ? `If you finish everything listed for ${TERM_LABELS[current.term].toLowerCase()}.`
            : "Not published yet, so this goes by what ran this year. Assumes you finish everything listed for winter."
        }
        onOpenCourse={onOpenCourse}
      />
    </div>
  );
}

function TermColumn({
  target,
  pinned,
  continuing = [],
  picks,
  note,
  onOpenCourse,
}: {
  target: PlanningTerm;
  pinned: EligibilityContext["planned"];
  /** Full-year courses suggested for the term before. */
  continuing?: readonly SuggestedPick[];
  picks: readonly SuggestedPick[];
  note: string;
  onOpenCourse: (code: string, sectionCode?: SectionCode) => void;
}): React.ReactElement {
  const coursesByKey = useCoursesByKey();
  // The ranking lags a click on Pin by a frame; don't list the course twice.
  const notPinned = (pick: SuggestedPick) =>
    !pinned.some((course) => course.courseCode === pick.code);
  const visible = picks.filter(notPinned);
  const carriedOver = continuing.filter(notPinned);
  const listed = pinned.length + carriedOver.length + visible.length;

  return (
    <section className="min-w-0">
      <h3 className="text-sm font-medium">{target.label}</h3>
      <p className="mt-0.5 text-xs text-muted-foreground lg:min-h-8">{note}</p>

      <ul className="mt-2 divide-y">
        {pinned.map((course) => (
          <CourseRow
            key={`${course.courseCode}:${course.sectionCode}`}
            code={course.courseCode}
            name={
              coursesByKey.get(`${course.courseCode}:${course.sectionCode}`)?.name ?? ""
            }
            sectionCode={course.sectionCode}
            pinnable={target.published}
            onOpenCourse={onOpenCourse}
          />
        ))}
        {carriedOver.map((pick) => (
          <CourseRow
            key={pick.code}
            code={pick.code}
            name={pick.course.name}
            sectionCode={pick.course.sectionCode}
            pinnable={target.published}
            onOpenCourse={onOpenCourse}
          >
            <p className="mt-0.5 text-xs text-muted-foreground">Continues from the fall</p>
            <Notes suggestion={pick} />
          </CourseRow>
        ))}
        {visible.map((pick) => (
          <PickRow
            key={pick.code}
            pick={pick}
            target={target}
            onOpenCourse={onOpenCourse}
          />
        ))}
      </ul>

      {listed < FULL_LOAD && (
        <p className="border-t py-2.5 text-xs text-muted-foreground">
          {listed === 0
            ? "No suggestions for this term. Check your course history and program requirements."
            : "Fill the rest with electives you like."}
        </p>
      )}
    </section>
  );
}

function PickRow({
  pick,
  target,
  onOpenCourse,
}: {
  pick: SuggestedPick;
  target: PlanningTerm;
  onOpenCourse: (code: string, sectionCode?: SectionCode) => void;
}): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const { alternatives } = pick;
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <CourseRow
      code={pick.code}
      name={pick.course.name}
      sectionCode={pick.course.sectionCode}
      pinnable={target.published}
      onOpenCourse={onOpenCourse}
    >
      <p className="mt-0.5 text-xs text-muted-foreground">{describe(pick)}</p>
      <Notes suggestion={pick} />
      {alternatives.length > 0 && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          className="mt-1 -ml-0.5 flex items-center gap-0.5 rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <Chevron className="size-3.5" />
          {alternatives.length === 1
            ? "1 other option"
            : `${alternatives.length} other options`}
        </button>
      )}
      {open && (
        <ul className="mt-1 rounded-md bg-muted/40 px-2.5">
          {alternatives.slice(0, MAX_ALTERNATIVES).map((other) => (
            <CourseRow
              key={other.code}
              code={other.code}
              name={other.course.name}
              sectionCode={other.course.sectionCode}
              pinnable={target.published}
              compact
              onOpenCourse={onOpenCourse}
            >
              <Notes suggestion={other} />
            </CourseRow>
          ))}
          {alternatives.length > MAX_ALTERNATIVES && (
            <li className="py-1.5 text-xs text-muted-foreground">
              And {alternatives.length - MAX_ALTERNATIVES} more.
            </li>
          )}
        </ul>
      )}
    </CourseRow>
  );
}

function CourseRow({
  code,
  name,
  sectionCode,
  pinnable,
  compact = false,
  onOpenCourse,
  children,
}: {
  code: string;
  name: string;
  sectionCode: SectionCode;
  pinnable: boolean;
  compact?: boolean;
  onOpenCourse: (code: string, sectionCode?: SectionCode) => void;
  children?: React.ReactNode;
}): React.ReactElement {
  const pinned = usePlanStore((state) =>
    state.plans
      .find((plan) => plan.id === state.activePlanId)
      ?.pinned.some(
        (course) => course.courseCode === code && course.sectionCode === sectionCode,
      ),
  );
  const pin = usePlanStore((state) => state.pin);
  const unpin = usePlanStore((state) => state.unpin);

  return (
    <li className={compact ? "py-1" : "py-2.5"}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onOpenCourse(code, sectionCode)}
          className={cn(
            "min-w-0 flex-1 truncate rounded-sm text-left hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            compact ? "text-xs" : "text-sm",
          )}
          title={name}
        >
          <span className="font-semibold">{code}</span>
          <span className="ml-2">{name}</span>
          {sectionCode === "Y" && (
            <span className="ml-1.5 text-xs text-muted-foreground">Full year</span>
          )}
        </button>
        {pinnable && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-pressed={pinned}
            aria-label={`${pinned ? "Unpin" : "Pin"} ${code}`}
            className={cn("-my-1", !pinned && "text-muted-foreground")}
            onClick={() => (pinned ? unpin : pin)(code, sectionCode)}
          >
            <Pin className={cn(pinned && "fill-current")} />
            {pinned ? "Pinned" : "Pin"}
          </Button>
        )}
      </div>
      {children}
    </li>
  );
}

/** Why it's here, most important reason first. */
function describe({ programs, breadth, leadsTo }: Suggestion): string {
  const reasons: string[] = [];
  const required = programs.filter((reason) => reason.required);
  const optional = programs.filter((reason) => !reason.required);
  const names = (list: typeof programs) =>
    list.map((reason) => reason.programName).join(" and ");

  if (required.length > 0) {
    reasons.push(`Required for ${names(required)}`);
  }

  if (optional.length > 0) {
    reasons.push(`Counts toward ${names(optional)}`);
  }

  if (breadth.length > 0) {
    reasons.push(`Breadth ${breadth.join(" and ")}`);
  }

  if (leadsTo.length > 0) {
    const rest = leadsTo.length - 2;

    reasons.push(
      `Leads to ${leadsTo.slice(0, 2).join(rest > 0 ? ", " : " and ")}${
        rest > 0 ? ` and ${rest} more` : ""
      }`,
    );
  }

  return reasons.join(" · ");
}

function Notes({ suggestion: { check, full, eligibility } }: { suggestion: Suggestion }) {
  const { status, prereq, coreq } = eligibility;
  if (!check && !full && status !== "on-track") {
    return null;
  }

  const reasons = [...new Set([...prereq.reasons, ...coreq.reasons])];
  const details = reasons.map((reason) => <p key={reason}>{reason}</p>);

  return (
    <div className="mt-0.5 text-xs break-words text-muted-foreground">
      {full && (
        <span className="text-amber-700 dark:text-amber-400">No open spots right now</span>
      )}
      {full && (check || status === "on-track") && " · "}
      {status === "on-track" && "On track if you complete the planned courses"}
      {check && (
        <>
          <span className="text-amber-700 dark:text-amber-400">
            {eligibilityLabel(status)} · {check}
          </span>
          {reasons.join(" ").length > 150 ? (
            <details>
              <summary className="cursor-pointer hover:text-foreground">Show requirements</summary>
              {details}
            </details>
          ) : details}
        </>
      )}
    </div>
  );
}

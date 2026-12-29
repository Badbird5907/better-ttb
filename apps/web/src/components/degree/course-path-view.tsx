import { Link } from "@tanstack/react-router";
import { courseCreditWeight, type Course, type SectionCode } from "@better-ttb/shared";
import { ArrowRight, Check, Network } from "lucide-react";
import * as React from "react";

import { formatCredits } from "@/lib/credits";
import { EligibilitySummary, StatusBadge } from "@/components/course/eligibility-summary";
import { RequisiteNotes } from "@/components/course/requisite-tree";
import { RequisiteSection, RequisiteView } from "@/components/course/requisite-view";
import {
  appliesTo, audienceLabel, checkCourse, courseEvidence, hasExplicitTiming, pathOffering,
  ruleStatus, SECTION_LABELS, type CourseCheck, type RuleCheck,
} from "@/components/course/rule-view";
import type { CreditsNode, ReqNode } from "@/lib/requisites/ast";
import { canEvaluateCredits, creditProgress, type CreditWeights } from "@/lib/requisites/credits";
import { creditWeights, type RequisiteGraph } from "@/lib/requisites/graph";
import { courseRequirements } from "@/lib/requisites/conditions";
import type { EligibilityStatus } from "@/lib/requisites/eligibility-types";
import type { CompletedCourses } from "@/lib/requisites/satisfies";
import { eligibilityLabel, useEligibilityContext } from "@/lib/requisites/use-eligibility";
import { useRequisiteGraph } from "@/lib/requisites/use-graph";
import { cn } from "@/lib/utils";
import { useCompletedCoursesStore } from "@/stores/completed-courses";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { PathCourseChip } from "./path-course-chip";
import {
  computeUnlockedCourses,
  flattenRequirementRows,
  groupUnlocksByLevel,
  rowLabel,
  rowOptions,
  summarizeRows,
  type RequirementRow,
  type UnlockedCourse,
} from "./path-utils";

/** How many levels of "…and what does THAT need?" we will reveal inline. */
const MAX_EXPAND_DEPTH = 3;

/** Unlocked courses shown before the "+N more" expander kicks in. */
const UNLOCK_CAP = 15;

export interface CoursePathViewProps {
  /** Focus course, e.g. "CSC236H1". */
  code: string;
  sectionCode?: SectionCode | undefined;
  /** Catalog courses (pass `catalog.courses`). */
  courses: Course[];
  /** Re-focus the panel on another course. */
  onOpenCourse?: ((code: string, sectionCode?: SectionCode) => void) | undefined;
  className?: string | undefined;
}

interface PathContextValue extends RuleCheck {
  onOpenCourse: ((code: string, sectionCode?: SectionCode) => void) | undefined;
}

const PathContext = React.createContext<PathContextValue | null>(null);

function usePathContext(): PathContextValue {
  const value = React.useContext(PathContext);

  if (value === null) {
    throw new Error("CoursePathView subcomponent rendered outside its provider");
  }

  return value;
}

/**
 * A legible, reading-order answer to "what do I need before this course, and
 * what does it unlock after?" — the calm alternative to the /tree DAG.
 */
export function CoursePathView({
  code,
  sectionCode,
  courses,
  onOpenCourse,
  className,
}: CoursePathViewProps): React.ReactElement {
  const graph = useRequisiteGraph(courses);
  const context = useEligibilityContext();
  const offerings = graph?.nodes.get(code)?.offerings ?? [];
  const offering = pathOffering(offerings, context, sectionCode);
  const check = React.useMemo(
    () => graph && offering && checkCourse(offering, graph, context),
    [graph, offering, context],
  );

  if (!check) {
    return (
      <p className={cn("text-sm text-muted-foreground", className)}>
        {!graph
          ? "Course catalog is still loading."
          : `${code}${sectionCode ? ` · ${SECTION_LABELS[sectionCode]}` : ""} is unavailable in this catalog.`}
      </p>
    );
  }

  const key = `${code}:${check.course.sectionCode}`;
  return (
    <div className={cn("ph-no-capture ph-mask space-y-4 [overflow-wrap:anywhere]", className)}>
      <PathHeader check={check} offerings={offerings} onOpenCourse={onOpenCourse} />
      <Separator />
      <EligibilitySummary check={check} />
      <BeforeZone key={`before:${key}`} check={check} onOpenCourse={onOpenCourse} />
      <Separator />
      <AfterZone key={`after:${key}`} check={check} onOpenCourse={onOpenCourse} />
    </div>
  );
}

type PathProps = {
  check: CourseCheck;
  onOpenCourse: CoursePathViewProps["onOpenCourse"];
};

function PathHeader({ check, offerings, onOpenCourse }: PathProps & { offerings: Course[] }) {
  const setCourse = useCompletedCoursesStore((state) => state.setCourse);
  const removeCourse = useCompletedCoursesStore((state) => state.removeCourse);
  const { course, context } = check;
  const { code, name, sectionCode } = course;
  const isCompleted = Object.hasOwn(context.completed, code);
  const weight = course.maxCredit ?? courseCreditWeight(code);
  const inTimetable = context.planned.some(
    (pin) => pin.courseCode === code && pin.sectionCode === sectionCode,
  );

  return (
    <header className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h2 className="font-mono text-base font-semibold">{code}</h2>
        <span className="text-sm text-muted-foreground">{name}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {offerings.length > 1 && onOpenCourse ? (
          <div role="group" aria-label="Course offering" className="flex flex-wrap gap-1">
            {offerings.map((item) => (
              <Button
                type="button"
                key={item.sectionCode}
                size="xs"
                variant={item.sectionCode === sectionCode ? "secondary" : "outline"}
                aria-pressed={item.sectionCode === sectionCode}
                onClick={() => onOpenCourse(code, item.sectionCode)}
              >
                {SECTION_LABELS[item.sectionCode]}
              </Button>
            ))}
          </div>
        ) : <span className="text-xs font-medium">{SECTION_LABELS[sectionCode]}</span>}
        {weight !== null && <span className="text-xs text-muted-foreground">{formatCredits(weight)} {weight === 1 ? "credit" : "credits"}</span>}

        {inTimetable && !isCompleted && (
          <span className="inline-flex items-center rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-800 dark:bg-sky-500/20 dark:text-sky-200">
            In your timetable
          </span>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className={cn(
              "text-muted-foreground",
              isCompleted &&
                "text-emerald-700 hover:text-emerald-700 dark:text-emerald-300 dark:hover:text-emerald-300",
            )}
            aria-pressed={isCompleted}
            onClick={() => {
              if (isCompleted) {
                removeCourse(code);
              } else {
                setCourse(code, null);
              }
            }}
          >
            <Check />
            {isCompleted ? "Completed" : "Mark completed"}
          </Button>

          <Button
            asChild
            variant="ghost"
            size="xs"
            className="text-muted-foreground"
          >
            <Link to="/tree" search={{ course: code }}>
              <Network />
              Open full graph
            </Link>
          </Button>
        </div>
      </div>
    </header>
  );
}

const EMERALD_PILL =
  "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300";
const AMBER_PILL =
  "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200";
const MUTED_PILL = "bg-muted text-muted-foreground";

function BeforeZone({ check, onOpenCourse }: PathProps) {
  const { course, requirements, context, result } = check;
  const visited = new Set([course.code]);
  return (
    <section className="space-y-3">
      {(["prereq", "coreq"] as const).map((kind) => {
        const prior = kind === "prereq";
        const parsed = requirements[kind];
        const html = (prior ? course.cmCourseInfo?.prerequisitesText : course.cmCourseInfo?.corequisitesText) ?? null;
        const rule = { ...check, kind, onOpenCourse };
        const rows = flattenRequirementRows(parsed.root).filter(({ node }) => appliesTo(node, context.faculty));
        const summary = prior && rows.length ? summarizeRows(rows, rule) : null;
        const hasContent = rows.length > 0 || parsed.notes.length > 0;
        return (
          <RequisiteSection
            key={kind}
            title={prior ? "Prerequisites" : "Corequisites"}
            status={result[kind].status}
            notes={parsed.notes}
            html={html}
            isEmpty={!html && !hasContent}
            available={requirements.sourceAvailable}
          >
            {hasContent && parsed.confidence !== "none" && (
              <PathContext.Provider value={rule}>
                {summary && (
                  <p className="text-xs text-muted-foreground">
                    {summary.total} requirement{summary.total === 1 ? "" : "s"} ·{" "}
                    {summary.satisfied} satisfied
                    {summary.unverified > 0 && ` · ${summary.unverified} unverified`}
                  </p>
                )}
                {!prior && rows.length > 0 && !rows.some(({ node }) => hasExplicitTiming(node)) && (
                  <p className="text-xs font-medium text-muted-foreground">Complete beforehand or take together</p>
                )}
                <RequirementList rows={rows} numbered={prior} depth={prior ? 0 : MAX_EXPAND_DEPTH} visited={visited} />
                <RequisiteNotes notes={parsed.notes} />
              </PathContext.Provider>
            )}
          </RequisiteSection>
        );
      })}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Requirement checklist
// ---------------------------------------------------------------------------

function RequirementList({
  rows,
  numbered,
  depth,
  visited,
}: {
  rows: readonly RequirementRow[];
  numbered: boolean;
  depth: number;
  visited: ReadonlySet<string>;
}): React.ReactElement | null {
  if (rows.length === 0) {
    return null;
  }

  return (
    <ol className={cn("space-y-2", !numbered && "space-y-1.5")}>
      {rows.map((row, index) => (
        <RequirementRowView
          key={row.id}
          row={row}
          index={index}
          numbered={numbered}
          depth={depth}
          visited={visited}
        />
      ))}
    </ol>
  );
}

function RequirementRowView({
  row,
  index,
  numbered,
  depth,
  visited,
}: {
  row: RequirementRow;
  index: number;
  numbered: boolean;
  depth: number;
  visited: ReadonlySet<string>;
}): React.ReactElement {
  const rule = usePathContext();
  const status = ruleStatus(row.node, rule);

  return (
    <li className="flex items-start gap-2">
      <StepMarker index={index} numbered={numbered} status={status} />
      <div className="min-w-0 flex-1 pt-px">
        <RowBody node={row.node} depth={depth} visited={visited} />
      </div>
    </li>
  );
}

function StepMarker({
  index,
  numbered,
  status,
}: {
  index: number;
  numbered: boolean;
  status: EligibilityStatus;
}): React.ReactElement {
  if (!numbered) {
    return (
      <span
        aria-hidden
        className={cn(
          "mt-2 size-1.5 shrink-0 rounded-full",
          status === "met" ? "bg-emerald-500" : "bg-muted-foreground/40",
        )}
      />
    );
  }

  return (
    <span
      className={cn(
        "inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold",
        status === "met"
          ? EMERALD_PILL
          : status === "review" || status === "grade-pending"
            ? AMBER_PILL
            : MUTED_PILL,
      )}
    >
      {status === "met" ? (
        <>
          <Check className="size-3" aria-hidden />
          <span className="sr-only">Requirement {index + 1} satisfied</span>
        </>
      ) : (
        index + 1
      )}
    </span>
  );
}

/**
 * One requirement rendered as a single wrapping line ("One of: A · B · C"),
 * plus—below the line—the inline prerequisite chains of any expanded chips.
 * Expansion state lives here so that expanded content never widens the chips.
 */
function RowBody({
  node,
  depth,
  visited,
}: {
  node: ReqNode;
  depth: number;
  visited: ReadonlySet<string>;
}): React.ReactElement {
  const [expanded, setExpanded] = React.useState<readonly string[]>([]);

  const toggle = React.useCallback((code: string) => {
    setExpanded((current) =>
      current.includes(code)
        ? current.filter((entry) => entry !== code)
        : [...current, code],
    );
  }, []);

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <OptionView node={node} depth={depth} visited={visited} expanded={expanded} onToggle={toggle} topLevel />
      </div>

      {expanded.map((code) => (
        <ExpandedChain key={code} code={code} depth={depth} visited={visited} />
      ))}
    </div>
  );
}

function OptionView({
  topLevel,
  node,
  depth,
  visited,
  expanded,
  onToggle,
}: {
  node: ReqNode;
  depth: number;
  visited: ReadonlySet<string>;
  topLevel?: boolean;
  expanded: readonly string[];
  onToggle: (code: string) => void;
}): React.ReactElement | null {
  const rule = usePathContext();
  const { graph, onOpenCourse, context } = rule;
  if (!appliesTo(node, context.faculty)) return null;
  const status = ruleStatus(node, rule);
  const audience = audienceLabel(node);
  const heading = audience && <strong className="text-xs">{audience}</strong>;

  if (node.type === "course") {
    const expandable = canExpand(rule, node.code, status, visited, depth);
    return (
      <>
        {heading}
        <PathCourseChip
          code={node.code}
          minGrade={node.minGrade}
          eligibility={status}
          annotation={courseEvidence(node.code, context, status, node.timing)}
          graph={graph}
          onOpenCourse={onOpenCourse}
          expandable={expandable}
          expanded={expanded.includes(node.code)}
          onToggleExpanded={expandable ? () => onToggle(node.code) : undefined}
        />
      </>
    );
  }

  if (node.type === "credits") {
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5 text-sm">
        {heading}
        {node.raw}
        <span className={cn("rounded-full px-1.5 text-[11px] font-medium", status === "met" ? EMERALD_PILL : MUTED_PILL)}>
          {creditPillLabel(node, status, context.completed, creditWeights(graph))}
        </span>
      </span>
    );
  }

  if (node.type === "text") {
    const nested = node.concurrentWith;
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5 text-sm">
        {heading}
        <span className="italic text-muted-foreground">{node.text}</span>
        {status === "review" ? <span className="text-xs text-muted-foreground">unverified</span> : <StatusBadge status={status} />}
        {nested && (
          <PathContext.Provider value={{ ...rule, kind: "coreq" }}>
            <OptionView node={nested} depth={depth} visited={visited} expanded={expanded} onToggle={onToggle} />
          </PathContext.Provider>
        )}
      </span>
    );
  }

  const children = rowOptions(node)?.filter((child) => appliesTo(child, context.faculty)) ?? [];
  if (!children.length) return null;
  return (
    <span className={cn("inline-flex min-w-0 flex-wrap items-center gap-1.5", !topLevel && "rounded-md border border-dashed px-1.5 py-1")}>
      {heading}
      <span className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
        {rowLabel(node)}
      </span>
      {(audience || status === "on-track" || status === "grade-pending") && <StatusBadge status={status} />}
      {children.map((child, index) => (
        <OptionView
          key={index}
          node={child}
          depth={depth}
          visited={visited}
          expanded={expanded}
          onToggle={onToggle}
        />
      ))}
    </span>
  );
}

/** Credits earned, where that one number shows why the rule is or isn't met. */
function creditPillLabel(
  node: CreditsNode,
  status: EligibilityStatus,
  completed: CompletedCourses,
  weights: CreditWeights,
): string {
  const earned = creditProgress(node, Object.keys(completed), weights, undefined, completed)?.earned ?? null;
  if (earned !== null && canEvaluateCredits(node) && !node.besides) {
    return `${formatCredits(earned)} earned · ${eligibilityLabel(status)}`;
  }
  return eligibilityLabel(status);
}

/** The inline "…and what does THAT need?" block under an expanded chip. */
function ExpandedChain({
  code,
  depth,
  visited,
}: {
  code: string;
  depth: number;
  visited: ReadonlySet<string>;
}): React.ReactElement | null {
  const { graph, context, onOpenCourse } = usePathContext();
  const offering = pathOffering(graph.nodes.get(code)?.offerings ?? [], context);
  const check = offering && checkCourse(offering, graph, context);
  const nextVisited = React.useMemo(
    () => new Set([...visited, code]),
    [visited, code],
  );

  if (!check) return null;
  const { prereq } = check.requirements;
  const rows = flattenRequirementRows(prereq.root).filter(({ node }) => appliesTo(node, context.faculty));
  return (
    <div className="ml-1 space-y-1.5 border-l border-border/70 pl-3">
      <p className="text-xs font-semibold">{code} · {SECTION_LABELS[check.course.sectionCode]}</p>
      <EligibilitySummary check={check} />
      <PathContext.Provider value={{ ...check, onOpenCourse, kind: "prereq" }}>
        <RequirementList rows={rows} numbered={false} depth={depth + 1} visited={nextVisited} />
        <RequisiteNotes notes={prereq.notes} />
      </PathContext.Provider>
      <RequisiteView
        title="Corequisites"
        html={check.course.cmCourseInfo?.corequisitesText ?? null}
        check={check}
        kind="coreq"
        onOpenCourse={onOpenCourse}
      />
    </div>
  );
}

function canExpand(
  { graph, context }: RuleCheck,
  code: string,
  status: EligibilityStatus,
  visited: ReadonlySet<string>,
  depth: number,
): boolean {
  if (status === "met" || visited.has(code) || depth + 1 > MAX_EXPAND_DEPTH) return false;
  const course = pathOffering(graph.nodes.get(code)?.offerings ?? [], context);
  if (!course) return false;
  const { prereq } = courseRequirements(course, graph);
  return prereq.confidence !== "none" && prereq.root !== null;
}

// ---------------------------------------------------------------------------
// 3. After
// ---------------------------------------------------------------------------

function AfterZone({ check, onOpenCourse }: PathProps) {
  const { graph, course, context } = check;
  const { code, sectionCode } = course;
  const [showAll, setShowAll] = React.useState(false);
  const hypothetical = !Object.hasOwn(context.completed, code) &&
    !context.planned.some((pin) => pin.courseCode === code && pin.sectionCode === sectionCode);
  const unlocked = React.useMemo(() => {
    // Keep a hypothetical pin out of completed history. It can only count in a qualifying term.
    const planned = hypothetical
      ? [...context.planned.filter((pin) => pin.courseCode !== code), { courseCode: code, sectionCode }]
      : context.planned;
    return computeUnlockedCourses(graph, code, { ...context, planned });
  }, [graph, code, context, hypothetical, sectionCode]);

  const visible = React.useMemo(
    () => (showAll ? unlocked : unlocked.slice(0, UNLOCK_CAP)),
    [showAll, unlocked],
  );
  const hidden = unlocked.length - visible.length;
  const groups = React.useMemo(() => groupUnlocksByLevel(visible), [visible]);
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold">
        Courses that list <span className="font-mono">{code}</span> as a prerequisite
      </h3>
      {unlocked.length > 0 && hypothetical && (
        <p className="text-xs text-muted-foreground">
          Checks below assume you add {code} to your plan ({SECTION_LABELS[sectionCode]}).
        </p>
      )}

      {unlocked.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No catalog course lists {code} as a prerequisite.
        </p>
      ) : (
        <div className="space-y-2.5">
          {groups.map((group) => (
            <div key={group.label} className="space-y-1.5">
              <p className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                {group.label}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {group.courses.map((course) => (
                  <UnlockChip
                    key={course.code}
                    course={course}
                    graph={graph}
                    onOpenCourse={onOpenCourse}
                  />
                ))}
              </div>
            </div>
          ))}

          {hidden > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="text-muted-foreground"
              onClick={() => setShowAll(true)}
            >
              <ArrowRight />+{hidden} more
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function UnlockChip({
  course,
  graph,
  onOpenCourse,
}: {
  course: UnlockedCourse;
  graph: RequisiteGraph;
  onOpenCourse: ((code: string, sectionCode?: SectionCode) => void) | undefined;
}): React.ReactElement {
  return (
    <PathCourseChip
      code={course.code}
      graph={graph}
      onOpenCourse={onOpenCourse && ((code) => onOpenCourse(code, course.sectionCode))}
      annotation={`${SECTION_LABELS[course.sectionCode]} · ${eligibilityLabel(course.status)}`}
      eligibility={course.status}
    />
  );
}

import { ChevronDown, ChevronRight } from "lucide-react";
import * as React from "react";

import type { GroupNode, ReqNode } from "@/lib/requisites/ast";
import { splitOptions } from "@/lib/requisites/availability";
import { courseRequirements } from "@/lib/requisites/conditions";
import { creditWeights, type RequisiteGraph } from "@/lib/requisites/graph";
import { courseStatus, evaluateReq, type CompletedCourses } from "@/lib/requisites/satisfies";
import { preferredOffering } from "@/lib/requisites/use-graph";
import { cn } from "@/lib/utils";
import type { EligibilityStatus } from "@/lib/requisites/eligibility-types";
import { StatusBadge } from "./eligibility-summary";
import {
  appliesTo, audienceLabel, groupHeading, checkCourse, pathOffering, courseEvidence, ruleStatus,
  type RuleCheck, SECTION_LABELS,
} from "./rule-view";
import { badgeVariants } from "@/components/ui/badge";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const MAX_DEPTH = 5;

const SATISFIED_COURSE_CLASSES =
  "border-emerald-300 bg-emerald-100 text-emerald-800 hover:bg-emerald-100/80 dark:border-emerald-500/40 dark:bg-emerald-500/20 dark:text-emerald-300";

const SATISFIED_GROUP_CLASSES =
  "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300";

interface TreeProps {
  completed: CompletedCourses;
  /** Exclusions use the same chips but never fold or expand into prerequisites. */
  rule?: RuleCheck | undefined;
  graph: RequisiteGraph | null;
  onOpenCourse: ((code: string) => void) | undefined;
  /** Courses already open above this branch, outermost first. */
  path: readonly string[];
}

/** Collapsible requirement tree. Courses expand to their own prerequisites. */
export function RequisiteTree({ node, ...tree }: TreeProps & { node: ReqNode }) {
  const { rule, graph, completed } = tree;
  if (!appliesTo(node, rule?.context.faculty)) return null;
  const status = rule && ruleStatus(node, rule);
  const audience = audienceLabel(node);
  const met = status
    ? status === "met"
    : evaluateReq(node, completed, graph ? creditWeights(graph) : undefined) === "met";

  return (
    <>
      {audience && <strong className="text-xs">{audience}</strong>}
      {node.type === "course" ? (
        <CourseBranch node={node} status={status} {...tree} />
      ) : node.type === "text" || node.type === "credits" ? (
        <div className="inline-flex flex-wrap items-center gap-1.5 text-sm">
          <span className={cn(
            node.type === "text" ? "italic text-muted-foreground" : "font-medium",
            met && "rounded-md px-1.5",
            met && SATISFIED_GROUP_CLASSES,
          )}>
            {met && !status && <span className="sr-only">Satisfied </span>}
            {node.type === "text" ? node.text : node.raw}
          </span>
          {status && <StatusBadge status={status} />}
        </div>
      ) : (
        <GroupBranch node={node} satisfied={met} {...tree} />
      )}
      {node.concurrentWith && rule && (
        <div className="basis-full">
          <RequisiteTree {...tree} node={node.concurrentWith} rule={{ ...rule, kind: "coreq" }} />
        </div>
      )}
    </>
  );
}

function GroupBranch({ node, satisfied, ...tree }: TreeProps & { node: GroupNode; satisfied: boolean }) {
  const [collapsed, setCollapsed] = React.useState(false);
  const Chevron = collapsed ? ChevronRight : ChevronDown;

  return (
    <div className="w-full space-y-1.5">
      <button
        type="button"
        className="inline-flex items-center gap-1 rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((current) => !current)}
      >
        <Chevron className="size-3.5" />
        <span
          className={cn(
            "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
            satisfied ? SATISFIED_GROUP_CLASSES : "bg-muted",
          )}
        >
          {groupHeading(node)}
          {satisfied && <span className="sr-only"> (satisfied)</span>}
        </span>
      </button>
      {!collapsed && (
        <div className="ml-[7px] border-l border-border/70 pl-3">
          <OptionList group={node} {...tree} />
        </div>
      )}
    </div>
  );
}

/** Wrapping row of a group's children, with unavailable options folded away. */
function OptionList({ group, ...tree }: TreeProps & { group: GroupNode }) {
  const [showFolded, setShowFolded] = React.useState(false);
  const children = group.children.filter((child) => appliesTo(child, tree.rule?.context.faculty));
  const { shown, folded } = splitOptions(
    { ...group, children }, tree.rule ? tree.graph : null, tree.completed, tree.rule?.context.planned,
  );
  const visible = showFolded ? [...shown, ...folded] : shown;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {visible.map((child) => (
        <RequisiteTree key={group.children.indexOf(child)} node={child} {...tree} />
      ))}
      {folded.length > 0 && (
        <button
          type="button"
          className="rounded px-1 py-0.5 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          aria-expanded={showFolded}
          onClick={() => setShowFolded((current) => !current)}
        >
          {showFolded ? "Show fewer" : `+${folded.length} not in catalog`}
        </button>
      )}
    </div>
  );
}

function CourseBranch({
  node: { code, minGrade, timing },
  status,
  rule,
  completed,
  graph,
  onOpenCourse,
  path,
}: TreeProps & { node: Extract<ReqNode, { type: "course" }>; status: EligibilityStatus | undefined }) {
  const [expanded, setExpanded] = React.useState(false);
  const chip = (
    <CourseChip
      code={code}
      minGrade={minGrade}
      timing={timing}
      status={status}
      rule={rule}
      completed={completed}
      graph={graph}
      onOpenCourse={onOpenCourse}
    />
  );

  if (!rule || !graph || path.includes(code)) return chip;
  const offering = pathOffering(graph.nodes.get(code)?.offerings ?? [], rule.context);
  if (!offering) return chip;
  const { prereq } = courseRequirements(offering, graph);
  if (!prereq.root || prereq.confidence === "none" || !appliesTo(prereq.root, rule.context.faculty)) return chip;

  if (path.length >= MAX_DEPTH) {
    return (
      <span className="inline-flex items-center gap-1">
        {chip}
        <span className="text-xs text-muted-foreground" title="Tree truncated">
          …
        </span>
      </span>
    );
  }

  const Chevron = expanded ? ChevronDown : ChevronRight;

  return (
    <div className={cn("space-y-1.5", expanded && "w-full")}>
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          className="inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          aria-expanded={expanded}
          aria-label={`${code} prerequisites`}
          onClick={() => setExpanded((current) => !current)}
        >
          <Chevron className="size-3.5" />
        </button>
        {chip}
      </div>
      {expanded && (
        <div className="ml-2.5 border-l border-border/70 pl-3">
          <p className="text-xs font-semibold">{code} · {SECTION_LABELS[offering.sectionCode]}</p>
          <RequisiteTree
            node={prereq.root}
            rule={{ ...checkCourse(offering, graph, rule.context), kind: "prereq" }}
            completed={completed}
            graph={graph}
            onOpenCourse={onOpenCourse}
            path={[...path, code]}
          />
          <RequisiteNotes notes={prereq.notes} />
        </div>
      )}
    </div>
  );
}

export function CourseChip({
  code,
  completed,
  minGrade,
  timing,
  rule,
  status,
  graph,
  onOpenCourse,
}: {
  code: string;
  completed: CompletedCourses;
  minGrade?: number | undefined;
  timing?: Extract<ReqNode, { type: "course" }>["timing"];
  rule?: RuleCheck | undefined;
  status?: EligibilityStatus | undefined;
  graph: RequisiteGraph | null;
  onOpenCourse: ((code: string) => void) | undefined;
}) {
  const node = graph?.nodes.get(code);
  const inCatalog = node?.inCatalog ?? false;
  const met = (status ?? courseStatus(code, minGrade, completed)) === "met";
  const evidence = rule && status && courseEvidence(code, rule.context, status, timing);
  const courseName = React.useMemo(() => {
    if (!node || node.offerings.length === 0) {
      return null;
    }
    return preferredOffering(node.offerings)?.name ?? null;
  }, [node]);

  const label = (
    <>
      {code}
      {minGrade !== undefined && (
        <span className="font-normal opacity-80">{` ≥${minGrade}%`}</span>
      )}
      {evidence && <span className="font-sans font-normal">{evidence}</span>}
    </>
  );

  if (inCatalog && onOpenCourse) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className={cn(
              badgeVariants({ variant: "secondary" }),
              "cursor-pointer flex-wrap whitespace-normal font-mono text-xs hover:bg-secondary/70 focus-visible:ring-[3px] focus-visible:ring-ring/50",
              met && SATISFIED_COURSE_CLASSES,
            )}
            onClick={() => onOpenCourse(code)}
          >
            {label}
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs">
          {courseName ?? code}
        </TooltipContent>
      </Tooltip>
    );
  }

  // Out-of-catalog: dimmed, non-interactive.
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            badgeVariants({ variant: "outline" }),
            "cursor-default flex-wrap whitespace-normal border-dashed font-mono text-xs",
            met
              ? SATISFIED_COURSE_CLASSES
              : "text-muted-foreground opacity-70",
          )}
        >
          {label}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">
        {inCatalog ? (courseName ?? code) : "Not in this plan’s catalog"}
      </TooltipContent>
    </Tooltip>
  );
}

export function RequisiteNotes({ notes }: { notes: string[] }) {
  if (notes.length === 0) {
    return null;
  }

  return (
    <div className="space-y-1">
      {notes.map((note, index) => (
        <p key={`${index}-${note.slice(0, 24)}`} className="text-xs text-muted-foreground">
          {note}
        </p>
      ))}
    </div>
  );
}

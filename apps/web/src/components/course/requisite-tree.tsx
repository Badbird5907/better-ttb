import { ChevronDown, ChevronRight } from "lucide-react";
import * as React from "react";

import type { GroupNode, ReqNode } from "@/lib/requisites/ast";
import { splitOptions } from "@/lib/requisites/availability";
import type { RequisiteGraph } from "@/lib/requisites/graph";
import { courseStatus, evaluateReq } from "@/lib/requisites/satisfies";
import { preferredOffering } from "@/lib/requisites/use-graph";
import { cn } from "@/lib/utils";
import { useCompletedCoursesStore } from "@/stores/completed-courses";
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
  graph: RequisiteGraph | null;
  onOpenCourse: ((code: string) => void) | undefined;
  /** Courses already open above this branch, outermost first. */
  path: readonly string[];
}

/** Collapsible requirement tree. Courses expand to their own prerequisites. */
export function RequisiteTree({ node, ...tree }: TreeProps & { node: ReqNode }) {
  const courses = useCompletedCoursesStore((state) => state.courses);

  if (node.type === "course") {
    return <CourseBranch code={node.code} minGrade={node.minGrade} {...tree} />;
  }

  if (node.type === "credits") {
    const met = evaluateReq(node, courses) === "met";
    return (
      <span
        className={cn(
          "text-sm font-medium",
          met && SATISFIED_GROUP_CLASSES,
          met && "rounded-md px-1.5",
        )}
      >
        {met && <span className="sr-only">Satisfied: </span>}
        {node.raw}
      </span>
    );
  }

  if (node.type === "text") {
    return <span className="text-sm italic text-muted-foreground">{node.text}</span>;
  }

  return <GroupBranch node={node} {...tree} />;
}

function GroupBranch({ node, ...tree }: TreeProps & { node: GroupNode }) {
  const [collapsed, setCollapsed] = React.useState(false);
  const courses = useCompletedCoursesStore((state) => state.courses);
  const label =
    node.type === "and" ? "ALL OF" : node.type === "or" ? "ONE OF" : `${node.n} OF`;
  const satisfied = evaluateReq(node, courses) === "met";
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
          {label}
          {satisfied && <span className="sr-only"> (satisfied)</span>}
        </span>
      </button>
      {!collapsed && (
        <div className="ml-[7px] border-l border-border/70 pl-3">
          <OptionList
            group={node}
            graph={tree.graph}
            renderOption={(child) => <RequisiteTree node={child} {...tree} />}
          />
        </div>
      )}
    </div>
  );
}

/** Wrapping row of a group's children, with unavailable options folded away. */
export function OptionList({
  group,
  graph,
  renderOption,
}: {
  group: GroupNode;
  graph: RequisiteGraph | null;
  renderOption: (node: ReqNode) => React.ReactNode;
}) {
  const [showFolded, setShowFolded] = React.useState(false);
  const courses = useCompletedCoursesStore((state) => state.courses);
  const { shown, folded } = splitOptions(group, graph, courses);
  const visible = showFolded ? [...shown, ...folded] : shown;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {visible.map((child) => (
        <React.Fragment key={group.children.indexOf(child)}>
          {renderOption(child)}
        </React.Fragment>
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
  code,
  minGrade,
  graph,
  onOpenCourse,
  path,
}: TreeProps & { code: string; minGrade: number | undefined }) {
  const [expanded, setExpanded] = React.useState(false);
  const node = graph?.nodes.get(code);
  const prereq = node?.requisites.prereq;
  const root = prereq && prereq.confidence !== "none" ? prereq.root : null;
  const chip = (
    <CourseChip
      code={code}
      minGrade={minGrade}
      graph={graph}
      onOpenCourse={onOpenCourse}
    />
  );

  if (!root || path.includes(code)) {
    return chip;
  }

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
          <RequisiteTree
            node={root}
            graph={graph}
            onOpenCourse={onOpenCourse}
            path={[...path, code]}
          />
        </div>
      )}
    </div>
  );
}

export function CourseChip({
  code,
  minGrade,
  graph,
  onOpenCourse,
}: {
  code: string;
  minGrade?: number | undefined;
  graph: RequisiteGraph | null;
  onOpenCourse: ((code: string) => void) | undefined;
}) {
  const courses = useCompletedCoursesStore((state) => state.courses);
  const node = graph?.nodes.get(code);
  const inCatalog = node?.inCatalog ?? false;
  const status = courseStatus(code, minGrade, courses);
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
              "cursor-pointer font-mono text-xs hover:bg-secondary/70 focus-visible:ring-[3px] focus-visible:ring-ring/50",
              status === "met" && SATISFIED_COURSE_CLASSES,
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
            "cursor-default border-dashed font-mono text-xs",
            status === "met"
              ? SATISFIED_COURSE_CLASSES
              : "text-muted-foreground opacity-70",
          )}
        >
          {label}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">
        Not in this plan’s catalog
      </TooltipContent>
    </Tooltip>
  );
}

import * as React from "react";

import {
  groupLabel,
  isCourseNode,
  isCreditsNode,
  isGroupNode,
  isTextNode,
  type ReqNode,
  type RequisiteContext,
} from "@/lib/requisites/ast";
import { creditWeights, type RequisiteGraph } from "@/lib/requisites/graph";
import { preferredOffering } from "@/lib/requisites/use-graph";
import { parseRequisite } from "@/lib/requisites/parse";
import { courseStatus, evaluateReq } from "@/lib/requisites/satisfies";
import { sanitizeHtml } from "@/lib/sanitize";
import { cn } from "@/lib/utils";
import { useCompletedCoursesStore } from "@/stores/completed-courses";
import { badgeVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

interface RequisiteViewProps {
  title: string;
  html: string | null;
  /** The course the text belongs to, and which of its requisites this is. */
  courseCode?: RequisiteContext["courseCode"];
  kind?: RequisiteContext["kind"];
  prerequisitesText?: RequisiteContext["prerequisitesText"];
  corequisitesText?: RequisiteContext["corequisitesText"];
  graph: RequisiteGraph | null;
  onOpenCourse?: ((code: string) => void) | undefined;
}

export function RequisiteView({
  title,
  html,
  courseCode,
  kind,
  prerequisitesText,
  corequisitesText,
  graph,
  onOpenCourse,
}: RequisiteViewProps) {
  const parsed = React.useMemo(
    () => parseRequisite(html, {
      courseCode, kind, corequisitesText, prerequisitesText,
      catalogue: graph ? { has: (code) => graph.nodes.get(code)?.inCatalog === true } : undefined,
    }),
    [html, courseCode, kind, corequisitesText, prerequisitesText, graph],
  );
  const hasNothing = parsed.root === null && parsed.notes.length === 0;

  return (
    <RequisiteSection title={title} html={html} isEmpty={hasNothing && parsed.confidence === "full"}>
      {parsed.confidence !== "none" && (
        <div className="space-y-2">
          {parsed.root && <ReqNodeView node={parsed.root} graph={graph} onOpenCourse={onOpenCourse} />}
          <RequisiteNotes notes={parsed.notes} />
        </div>
      )}
    </RequisiteSection>
  );
}

/** A box that switches between what was read and the calendar's text, or shows only the text. */
export function RequisiteSection({
  title,
  html,
  isEmpty,
  children,
}: {
  title: string;
  html: string | null;
  isEmpty: boolean;
  children: React.ReactNode;
}) {
  const [showOriginal, setShowOriginal] = React.useState(false);
  const sanitized = React.useMemo(() => sanitizeHtml(html), [html]);

  if (isEmpty || sanitized.length === 0) {
    return (
      <section className="rounded-md border p-3">
        <h3 className="mb-2 text-sm font-semibold">{title}</h3>
        <p className="text-sm text-muted-foreground">None listed</p>
      </section>
    );
  }

  return (
    <section className="rounded-md border p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {children && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="text-muted-foreground"
            onClick={() => setShowOriginal((current) => !current)}
          >
            {showOriginal ? "Show parsed" : "Show original"}
          </Button>
        )}
      </div>

      {children && !showOriginal ? (
        children
      ) : (
        <div
          className="text-sm leading-6 text-muted-foreground [&_a]:text-primary"
          dangerouslySetInnerHTML={{ __html: sanitized }}
        />
      )}
    </section>
  );
}

function RequisiteNotes({ notes }: { notes: string[] }) {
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

// ---------------------------------------------------------------------------
// AST renderer (shared with mini-prereq-tree.tsx)
// ---------------------------------------------------------------------------

const SATISFIED_COURSE_CLASSES =
  "border-emerald-300 bg-emerald-100 text-emerald-800 hover:bg-emerald-100/80 dark:border-emerald-500/40 dark:bg-emerald-500/20 dark:text-emerald-300";

const SATISFIED_GROUP_CLASSES =
  "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300";

export function ReqNodeView({
  node,
  graph,
  onOpenCourse,
}: {
  node: ReqNode;
  graph: RequisiteGraph | null;
  onOpenCourse: ((code: string) => void) | undefined;
}) {
  const courses = useCompletedCoursesStore((state) => state.courses);

  if (isCourseNode(node)) {
    return (
      <CourseChip
        code={node.code}
        minGrade={node.minGrade}
        graph={graph}
        onOpenCourse={onOpenCourse}
      />
    );
  }

  const weights = graph ? creditWeights(graph) : undefined;

  if (isCreditsNode(node)) {
    const status = evaluateReq(node, courses, weights);
    const met = status === "met";
    return (
      <span
        className={cn(
          "text-sm font-medium",
          met && SATISFIED_GROUP_CLASSES,
          met && "rounded-md px-1.5",
        )}
      >
        {met && <span className="sr-only">Satisfied: </span>}
        {status === "unknown" && <span className="text-muted-foreground">Check: </span>}
        {node.raw}
      </span>
    );
  }

  if (isTextNode(node)) {
    return <span className="text-sm italic text-muted-foreground">{node.text}</span>;
  }

  // Group node (and / or / nOf).
  const status = evaluateReq(node, courses, weights);
  const allLeaves = node.children.every(
    (child) => isCourseNode(child) || isCreditsNode(child) || isTextNode(child),
  );

  return (
    <div className="space-y-1">
      <GroupBadge label={groupLabel(node)} satisfied={status === "met"} />
      {allLeaves ? (
        <div className="flex flex-wrap items-center gap-1.5 pl-1">
          {node.children.map((child, index) => (
            <ReqNodeView
              key={index}
              node={child}
              graph={graph}
              onOpenCourse={onOpenCourse}
            />
          ))}
        </div>
      ) : (
        <div className="ml-1 space-y-1.5 border-l border-border/70 pl-3">
          {node.children.map((child, index) => (
            <div key={index}>
              <ReqNodeView node={child} graph={graph} onOpenCourse={onOpenCourse} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function GroupBadge({
  label,
  satisfied = false,
}: {
  label: string;
  satisfied?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
        satisfied
          ? SATISFIED_GROUP_CLASSES
          : "bg-muted text-muted-foreground",
      )}
    >
      {label}
    </span>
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

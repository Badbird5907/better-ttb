import * as React from "react";

import {
  isCourseNode,
  isCreditsNode,
  isTextNode,
  type ReqNode,
  type RequisiteKind,
} from "@/lib/requisites/ast";
import { creditWeights, type RequisiteGraph } from "@/lib/requisites/graph";
import { preferredOffering } from "@/lib/requisites/use-graph";
import type { EligibilityStatus } from "@/lib/requisites/eligibility-types";
import { courseStatus, evaluateReq } from "@/lib/requisites/satisfies";
import { sanitizeHtml, stripHtml } from "@/lib/sanitize";
import { cn } from "@/lib/utils";
import { useCompletedCoursesStore } from "@/stores/completed-courses";
import { badgeVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import { StatusBadge } from "./eligibility-summary";
import {
  appliesTo, audienceLabel, groupHeading, courseEvidence, ruleStatus,
  type CourseCheck, type RuleCheck,
} from "./rule-view";

interface RequisiteViewProps {
  title: string;
  html: string | null;
  kind: RequisiteKind;
  check: CourseCheck | null;
  onOpenCourse?: ((code: string) => void) | undefined;
}

export function RequisiteView({ title, html, kind, check, onOpenCourse }: RequisiteViewProps) {
  const parsed = check?.requirements[kind];
  const status = check && kind !== "recprep" ? check.result[kind].status : undefined;
  return (
    <RequisiteSection
      title={title}
      html={html}
      status={status}
      notes={parsed?.notes}
      isEmpty={!html && !parsed?.root && !parsed?.notes.length}
      available={check?.requirements.sourceAvailable ?? false}
    >
      {check && parsed && parsed.confidence !== "none" && (parsed.root || parsed.notes.length > 0) && (
        <div className="space-y-2">
          {parsed.root && (
            <ReqNodeView
              node={parsed.root}
              graph={check.graph}
              rule={{ ...check, kind }}
              onOpenCourse={onOpenCourse}
            />
          )}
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
  available = true,
  notes = [],
  status,
  children,
}: {
  title: string;
  html: string | null;
  isEmpty: boolean;
  available?: boolean;
  notes?: string[] | undefined;
  status?: EligibilityStatus | undefined;
  children: React.ReactNode;
}) {
  const [showOriginal, setShowOriginal] = React.useState(false);
  const sanitized = React.useMemo(() => sanitizeHtml(html), [html]);

  const hasOriginal = sanitized.length > 0;
  const raw = stripHtml(sanitized);
  // Timetable notes can supply a whole rule even when the calendar field is empty.
  const extra = notes.filter((note) => !raw.includes(note));

  return (
    <section className="ph-no-capture ph-mask min-w-0 space-y-2 rounded-md border p-3 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {status && <StatusBadge status={status} />}
        {children && !isEmpty && hasOriginal && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="ml-auto text-muted-foreground"
            aria-label={`${showOriginal ? "Show parsed" : "Show original"} ${title.toLowerCase()}`}
            onClick={() => setShowOriginal((current) => !current)}
          >
            {showOriginal ? "Show parsed" : "Show original"}
          </Button>
        )}
      </div>

      {isEmpty ? (
        !available || !status ? (
          <p className="text-sm text-muted-foreground">{available ? "None listed" : "Unavailable"}</p>
        ) : null
      ) : children && !showOriginal ? (
        children
      ) : (
        <>
          {hasOriginal && (
            <div
              className="text-sm leading-6 text-muted-foreground [&_a]:text-primary"
              dangerouslySetInnerHTML={{ __html: sanitized }}
            />
          )}
          <RequisiteNotes notes={extra} />
        </>
      )}
    </section>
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
  rule,
  onOpenCourse,
}: {
  node: ReqNode;
  graph: RequisiteGraph | null;
  rule?: RuleCheck | undefined;
  onOpenCourse: ((code: string) => void) | undefined;
}) {
  // Exclusions share the renderer but only compare against completed courses.
  const courses = useCompletedCoursesStore((state) => state.courses);
  if (!appliesTo(node, rule?.context.faculty)) return null;
  const status = rule ? ruleStatus(node, rule) : undefined;
  const audience = audienceLabel(node);
  const links = { graph, onOpenCourse };
  const nested = node.concurrentWith;

  if (isCourseNode(node)) {
    return (
      <>
        {audience && <strong className="text-xs">{audience}</strong>}
        <CourseChip
          code={node.code}
          minGrade={node.minGrade}
          timing={node.timing}
          rule={rule}
          status={status}
          {...links}
        />
      </>
    );
  }

  const met = status
    ? status === "met"
    : evaluateReq(node, courses, graph ? creditWeights(graph) : undefined) === "met";
  if (isCreditsNode(node) || isTextNode(node)) {
    return (
      <div className="inline-flex flex-wrap items-center gap-1.5 text-sm">
        {audience && <strong>{audience}</strong>}
        <span className={cn(
          node.type === "text" ? "italic text-muted-foreground" : "font-medium",
          met && "rounded-md px-1.5",
          met && SATISFIED_GROUP_CLASSES,
        )}>
          {met && !status && <span className="sr-only">Satisfied </span>}
          {node.type === "text" ? node.text : node.raw}
        </span>
        {status && <StatusBadge status={status} />}
        {nested && rule && (
          <div className="basis-full">
            <ReqNodeView node={nested} rule={{ ...rule, kind: "coreq" }} {...links} />
          </div>
        )}
      </div>
    );
  }

  const children = node.children.filter((child) => appliesTo(child, rule?.context.faculty));
  if (!children.length) return null;
  const allLeaves = children.every(
    (child) => isCourseNode(child) || isCreditsNode(child) || isTextNode(child),
  );

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-1.5">
        {audience && <strong className="text-xs">{audience}</strong>}
        <span className={cn(
          "rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
          met ? SATISFIED_GROUP_CLASSES : "bg-muted text-muted-foreground",
        )}>
          {groupHeading(node)}
        </span>
        {status && <StatusBadge status={status} />}
      </div>
      <div className={allLeaves
        ? "flex flex-wrap items-center gap-1.5 pl-1"
        : "ml-1 space-y-1.5 border-l border-border/70 pl-3"}
      >
        {children.map((child, index) => (
          <ReqNodeView key={index} node={child} rule={rule} {...links} />
        ))}
      </div>
    </div>
  );
}

export function CourseChip({
  code,
  minGrade,
  timing,
  rule,
  status,
  graph,
  onOpenCourse,
}: {
  code: string;
  minGrade?: number | undefined;
  timing?: Extract<ReqNode, { type: "course" }>["timing"];
  rule?: RuleCheck | undefined;
  status?: EligibilityStatus | undefined;
  graph: RequisiteGraph | null;
  onOpenCourse: ((code: string) => void) | undefined;
}) {
  const courses = useCompletedCoursesStore((state) => state.courses);
  const node = graph?.nodes.get(code);
  const inCatalog = node?.inCatalog ?? false;
  const met = (status ?? courseStatus(code, minGrade, courses)) === "met";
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

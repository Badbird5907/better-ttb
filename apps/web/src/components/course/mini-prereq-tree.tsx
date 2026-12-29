import { Link } from "@tanstack/react-router";
import { ChevronDown, ChevronRight, Network } from "lucide-react";
import * as React from "react";

import type { GroupNode, ReqNode } from "@/lib/requisites/ast";
import type { RequisiteGraph } from "@/lib/requisites/graph";
import { courseRequirements } from "@/lib/requisites/conditions";
import { cn } from "@/lib/utils";
import { badgeVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CourseChip, ReqNodeView, RequisiteNotes, RequisiteView } from "./requisite-view";
import { EligibilitySummary, StatusBadge } from "./eligibility-summary";
import {
  appliesTo, audienceLabel, groupHeading, checkCourse, linkedOfferings, pathOffering, ruleStatus, SECTION_LABELS,
  type CourseCheck, type RuleCheck,
} from "./rule-view";

const MAX_DEPTH = 5;
const DIRECT_DEPENDENT_CAP = 24;

// Within a group, once this many children are out-of-catalog, collapse all but
// the first few into a single "+N more" chip to keep the tree scannable.
const OUT_OF_CATALOG_COLLAPSE_THRESHOLD = 4;
const OUT_OF_CATALOG_KEEP = 3;

const SATISFIED_GROUP_CLASSES =
  "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300";

interface MiniPrereqTreeProps {
  check: CourseCheck;
  onOpenCourse?: ((code: string) => void) | undefined;
}

export function MiniPrereqTree({
  check,
  onOpenCourse,
}: MiniPrereqTreeProps) {
  const { graph, course: { code }, requirements: { prereq } } = check;
  const hasStructuredPrereq = prereq.confidence !== "none" && prereq.root !== null &&
    appliesTo(prereq.root, check.context.faculty);

  const dependents = React.useMemo(
    () => linkedOfferings(graph, code, check.context).map((course) => course.code).sort(),
    [graph, code, check.context],
  );

  if (!hasStructuredPrereq && dependents.length === 0) {
    return null;
  }

  return (
    <section className="ph-no-capture ph-mask space-y-3 [overflow-wrap:anywhere]">
      <h3 className="text-sm font-semibold">Prerequisite tree</h3>

      {hasStructuredPrereq && prereq.root && (
        <div className="rounded-md border p-3">
          <PrereqBranch
            node={prereq.root}
            rule={{ ...check, kind: "prereq" }}
            onOpenCourse={onOpenCourse}
            visited={new Set([code])}
            depth={0}
          />
        </div>
      )}

      <RequiredBy
        dependents={dependents}
        graph={graph}
        onOpenCourse={onOpenCourse}
      />

      <Button asChild variant="outline" size="sm">
        <Link to="/tree" search={{ course: code }}>
          <Network />
          View full tree
        </Link>
      </Button>
    </section>
  );
}

/**
 * Renders an AST branch, but course leaves that themselves carry structured
 * prerequisites gain an expand toggle that reveals their prereq tree inline.
 */
function PrereqBranch({
  node,
  rule,
  onOpenCourse,
  visited,
  depth,
}: {
  node: ReqNode;
  rule: RuleCheck;
  onOpenCourse: ((code: string) => void) | undefined;
  visited: Set<string>;
  depth: number;
}) {
  if (!appliesTo(node, rule.context.faculty)) return null;
  // Course leaf: maybe expandable.
  if (node.type === "course") {
    return (
      <ExpandableCourse
        leaf={node}
        rule={rule}
        onOpenCourse={onOpenCourse}
        visited={visited}
        depth={depth}
      />
    );
  }

  // Non-course leaves render as plain nodes (credits / text).
  if (node.type === "credits" || node.type === "text") {
    return <ReqNodeView node={node} graph={rule.graph} rule={rule} onOpenCourse={onOpenCourse} />;
  }

  // Group node (and / or / nOf): collapsible label + children.
  return (
    <GroupBranch
      node={node}
      rule={rule}
      onOpenCourse={onOpenCourse}
      visited={visited}
      depth={depth}
    />
  );
}

function GroupBranch({
  node,
  rule,
  onOpenCourse,
  visited,
  depth,
}: {
  node: GroupNode;
  rule: RuleCheck;
  onOpenCourse: ((code: string) => void) | undefined;
  visited: Set<string>;
  depth: number;
}) {
  const [collapsed, setCollapsed] = React.useState(false);
  const [extrasExpanded, setExtrasExpanded] = React.useState(false);
  const { graph } = rule;

  const label = [audienceLabel(node), groupHeading(node)].filter(Boolean).join(" · ");
  const status = ruleStatus(node, rule);
  const children = node.children.filter((child) => appliesTo(child, rule.context.faculty));

  const isOutOfCatalog = (child: ReqNode) =>
    child.type === "course" && graph.nodes.get(child.code)?.inCatalog !== true;
  const outOfCatalogCount = children.filter(isOutOfCatalog).length;
  const collapseExtras =
    outOfCatalogCount >= OUT_OF_CATALOG_COLLAPSE_THRESHOLD && !extrasExpanded;
  const hiddenCount = outOfCatalogCount - OUT_OF_CATALOG_KEEP;

  // Render children in order, but once we've shown OUT_OF_CATALOG_KEEP
  // out-of-catalog leaves, replace the remainder with a single "+N more" chip.
  const items: React.ReactNode[] = [];
  let outOfCatalogSeen = 0;
  children.forEach((child, index) => {
    if (collapseExtras && isOutOfCatalog(child)) {
      outOfCatalogSeen += 1;
      if (outOfCatalogSeen > OUT_OF_CATALOG_KEEP) {
        if (outOfCatalogSeen === OUT_OF_CATALOG_KEEP + 1) {
          items.push(
            <div key="more">
              <MoreChip
                count={hiddenCount}
                onClick={() => setExtrasExpanded(true)}
              />
            </div>,
          );
        }
        return;
      }
    }

    items.push(
      <div key={index}>
        <PrereqBranch
          node={child}
          rule={rule}
          onOpenCourse={onOpenCourse}
          visited={visited}
          depth={depth}
        />
      </div>,
    );
  });

  if (!children.length) return null;
  return (
    <div className="space-y-1">
      <button
        type="button"
        className="inline-flex flex-wrap items-center gap-1 rounded text-left text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((current) => !current)}
      >
        {collapsed ? (
          <ChevronRight className="size-3.5" />
        ) : (
          <ChevronDown className="size-3.5" />
        )}
        <span
          className={cn(
            "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
            status === "met" ? SATISFIED_GROUP_CLASSES : "bg-muted",
          )}
        >
          {label}
        </span>
        <StatusBadge status={status} />
      </button>
      {!collapsed && (
        <div className="ml-1 space-y-1.5 border-l border-border/70 pl-3">
          {items}
        </div>
      )}
    </div>
  );
}

function MoreChip({
  count,
  onClick,
}: {
  count: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        badgeVariants({ variant: "outline" }),
        "cursor-pointer border-dashed font-mono text-xs text-muted-foreground opacity-70 hover:text-foreground hover:opacity-100 focus-visible:ring-[3px] focus-visible:ring-ring/50",
      )}
    >
      +{count} more…
    </button>
  );
}

function ExpandableCourse({
  leaf,
  rule,
  onOpenCourse,
  visited,
  depth,
}: {
  leaf: Extract<ReqNode, { type: "course" }>;
  rule: RuleCheck;
  onOpenCourse: ((code: string) => void) | undefined;
  visited: Set<string>;
  depth: number;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const { graph, context } = rule;
  const { code } = leaf;
  const offering = pathOffering(graph.nodes.get(code)?.offerings ?? [], context);
  const prereq = offering && courseRequirements(offering, graph).prereq;
  const nested = expanded && offering && checkCourse(offering, graph, context);

  const cyclic = visited.has(code);
  const atMaxDepth = depth + 1 >= MAX_DEPTH;
  const expandable =
    !cyclic &&
    prereq !== null &&
    prereq.confidence !== "none" &&
    prereq.root !== null;

  const chip = <ReqNodeView node={leaf} rule={rule} graph={graph} onOpenCourse={onOpenCourse} />;

  if (!expandable) {
    return <div className="inline-flex max-w-full items-center gap-1">{chip}</div>;
  }

  if (atMaxDepth) {
    return (
      <div className="inline-flex items-center gap-1">
        {chip}
        <span className="text-xs text-muted-foreground" title="Tree truncated">
          …
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <button
          type="button"
          className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          aria-expanded={expanded}
          aria-label={expanded ? `Collapse ${code} prerequisites` : `Expand ${code} prerequisites`}
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? (
            <ChevronDown className="size-3.5" />
          ) : (
            <ChevronRight className="size-3.5" />
          )}
        </button>
        {chip}
      </div>
      {nested && prereq?.root && (
        <div className="ml-2 space-y-2 border-l border-border/70 pl-3">
          <p className="text-xs font-semibold">{code} · {SECTION_LABELS[nested.course.sectionCode]}</p>
          <EligibilitySummary check={nested} />
          <PrereqBranch
            node={prereq.root}
            rule={{ ...nested, kind: "prereq" }}
            onOpenCourse={onOpenCourse}
            visited={new Set(visited).add(code)}
            depth={depth + 1}
          />
          <RequisiteNotes notes={prereq.notes} />
          <RequisiteView
            title="Corequisites"
            html={nested.course.cmCourseInfo?.corequisitesText ?? null}
            check={nested}
            kind="coreq"
            onOpenCourse={onOpenCourse}
          />
        </div>
      )}
    </div>
  );
}

function RequiredBy({
  dependents,
  graph,
  onOpenCourse,
}: {
  dependents: string[];
  graph: RequisiteGraph;
  onOpenCourse: ((code: string) => void) | undefined;
}) {
  const [expanded, setExpanded] = React.useState(false);

  if (dependents.length === 0) {
    return null;
  }

  const capped = expanded ? dependents : dependents.slice(0, DIRECT_DEPENDENT_CAP);
  const remaining = dependents.length - capped.length;

  return (
    <div className="space-y-1.5">
      <h4 className="text-xs font-semibold text-muted-foreground">
        Listed as a prerequisite by ({dependents.length})
      </h4>
      <div className="flex flex-wrap gap-1.5">
        {capped.map((depCode) => (
          <CourseChip
            key={depCode}
            code={depCode}
            graph={graph}
            onOpenCourse={onOpenCourse}
          />
        ))}
        {remaining > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="text-muted-foreground"
            onClick={() => setExpanded(true)}
          >
            +{remaining} more
          </Button>
        )}
      </div>
    </div>
  );
}

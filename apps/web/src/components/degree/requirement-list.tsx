import type {
  ClauseProgress,
  ClauseStatus,
  ProgramClause,
  ProgramCompletion,
  ProgramProgress,
} from "@better-ttb/shared";
import { programClauseKey } from "@better-ttb/shared";
import {
  Check,
  ChevronDown,
  Circle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  ListTree,
} from "lucide-react";
import * as React from "react";

import { cn } from "@/lib/utils";
import { NO_OVERRIDES, useDegreePlanStore } from "@/stores/degree";
import { formatCredits } from "./program-meta";
import {
  buildReqView,
  hasSteps,
  ReqBlock,
  ReqSteps,
  tidyText,
} from "./req-view";

/**
 * The requirements checklist for one program: sections -> clauses, each clause
 * with an automatic status, the courses it matched, and a manual override.
 *
 * The parse is best-effort (see `parseCompletionRequirements` in the shared
 * package), so every non-advisory clause is hand-checkable: the evaluator's
 * "unknown" is an invitation for the student to decide, not a dead end.
 */

const STATUS_ICONS: Readonly<
  Record<ClauseStatus, React.ComponentType<{ className?: string }>>
> = {
  met: CircleCheck,
  partial: CircleDot,
  unmet: Circle,
  unknown: CircleDashed,
};

const STATUS_CLASSES: Readonly<Record<ClauseStatus, string>> = {
  met: "text-emerald-600 dark:text-emerald-400",
  partial: "text-amber-600 dark:text-amber-400",
  unmet: "text-muted-foreground/50",
  unknown: "text-muted-foreground/70",
};

const STATUS_LABELS: Readonly<Record<ClauseStatus, string>> = {
  met: "Met",
  partial: "In progress",
  unmet: "Not started",
  unknown: "Can't verify",
};

export function RequirementList({
  programId,
  completion,
  progress,
  onToggleOverride,
}: {
  programId: string;
  completion: ProgramCompletion;
  progress: ProgramProgress;
  onToggleOverride: (clauseKey: string) => void;
}): React.ReactElement {
  const collapsed = useDegreePlanStore(
    (state) => state.collapsedClauses[programId] ?? NO_OVERRIDES,
  );
  const setCollapsedClauses = useDegreePlanStore((state) => state.setCollapsedClauses);
  // Notes have nothing to collapse.
  const clauseKeys = completion.sections.flatMap((section, sectionIndex) =>
    section.clauses.flatMap((clause, clauseIndex) =>
      clause.advisory ? [] : programClauseKey(sectionIndex, clauseIndex),
    ),
  );
  const allCollapsed = clauseKeys.every((key) => collapsed.includes(key));

  return (
    <div className="space-y-4">
      {clauseKeys.length > 1 && (
        <button
          type="button"
          onClick={() => setCollapsedClauses(programId, allCollapsed ? [] : clauseKeys)}
          className="rounded-sm text-[11px] text-muted-foreground underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {allCollapsed ? "Expand all" : "Collapse all"}
        </button>
      )}
      {completion.sections.map((section, sectionIndex) => (
        <section key={sectionIndex} className="space-y-2">
          {(section.label !== null || section.credits !== null) && (
            <div className="flex items-baseline gap-2">
              {section.label !== null && (
                <h4 className="text-xs font-semibold tracking-wide text-foreground uppercase">
                  {section.label}
                </h4>
              )}
              {section.credits !== null && (
                <span className="text-xs text-muted-foreground">
                  {formatCredits(section.credits)} credits
                </span>
              )}
            </div>
          )}

          <ul className="space-y-2">
            {section.clauses.map((clause, clauseIndex) => {
              const key = programClauseKey(sectionIndex, clauseIndex);

              return (
                <ClauseRow
                  key={key}
                  clause={clause}
                  progress={progress.clauses[key]}
                  collapsed={collapsed.includes(key)}
                  onToggleCollapsed={() =>
                    setCollapsedClauses(
                      programId,
                      collapsed.includes(key)
                        ? collapsed.filter((entry) => entry !== key)
                        : [...collapsed, key],
                    )
                  }
                  onToggleOverride={onToggleOverride}
                />
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/**
 * Long calendar notes (some run to whole paragraphs of departmental prose)
 * collapse to a few lines with an inline expander. The threshold is a
 * character-count heuristic rather than a measured overflow so the server and
 * first client paint agree on whether the button renders.
 */
const ADVISORY_CLAMP_THRESHOLD = 320;

function AdvisoryNoteText({ text }: { text: string }): React.ReactElement {
  const [expanded, setExpanded] = React.useState(false);
  const clampable = text.length > ADVISORY_CLAMP_THRESHOLD;

  return (
    <div className="min-w-0 flex-1">
      <p
        className={cn(
          "text-xs leading-relaxed text-muted-foreground",
          clampable && !expanded && "line-clamp-3",
        )}
      >
        {text}
      </p>
      {clampable && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="mt-0.5 text-xs font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground"
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

function ClauseRow({
  clause,
  progress,
  collapsed,
  onToggleCollapsed,
  onToggleOverride,
}: {
  clause: ProgramClause;
  progress: ClauseProgress | undefined;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onToggleOverride: (clauseKey: string) => void;
}): React.ReactElement {
  const bodyId = React.useId();
  const [showSteps, setShowSteps] = React.useState(false);
  const req = progress?.effectiveReq ?? clause.req;
  const { heading, view } = React.useMemo(
    () =>
      req === null
        ? { heading: null, view: null }
        : buildReqView(req),
    [req],
  );

  if (clause.advisory) {
    return (
      <li className="flex items-baseline gap-2 rounded-md bg-muted/40 px-2.5 py-1.5">
        <span className="shrink-0 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
          Note
        </span>
        <AdvisoryNoteText text={clause.text} />
      </li>
    );
  }

  const status = progress?.status ?? "unknown";
  const manual = progress?.manual ?? false;
  const StatusIcon = STATUS_ICONS[status];
  // The parser reads some credit counts as 0, which says nothing useful.
  const requiredCredits =
    (progress?.requiredCredits ?? clause.credits) || null;
  const earnedCredits = progress?.earnedCredits ?? 0;
  const canShowSteps = hasSteps(view);
  // Without its text, the header would otherwise be just an icon.
  const untitled =
    !collapsed &&
    heading === null &&
    clause.index === null &&
    requiredCredits === null;
  const showHint = status === "unknown" && !manual;

  return (
    <li
      className={cn(
        "rounded-md border px-2.5 py-2 transition-colors",
        status === "met"
          ? "border-emerald-300/60 bg-emerald-50/50 dark:border-emerald-500/30 dark:bg-emerald-500/5"
          : "border-border bg-card",
      )}
    >
      <button
        type="button"
        aria-expanded={!collapsed}
        aria-controls={bodyId}
        onClick={onToggleCollapsed}
        className="group/clause flex w-full items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <StatusIcon
          className={cn("size-4 shrink-0", STATUS_CLASSES[status])}
          aria-hidden
        />
        <span className={cn(!untitled && "sr-only", "text-xs text-muted-foreground")}>
          {STATUS_LABELS[status]}
        </span>
        {clause.index !== null && (
          <span className="shrink-0 text-xs font-semibold text-muted-foreground">
            {clause.index}.
          </span>
        )}
        {requiredCredits !== null && (
          <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
            {formatCredits(earnedCredits)} / {formatCredits(requiredCredits)} cr
          </span>
        )}
        {progress?.evidence?.warning && (
          <span className="shrink-0 text-xs font-medium text-destructive">Over limit</span>
        )}
        {manual && (
          <span className="shrink-0 rounded-full border border-emerald-300 bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/20 dark:text-emerald-300">
            manual
          </span>
        )}
        <span
          className={cn(
            "min-w-0 flex-1 text-xs",
            collapsed ? "truncate text-muted-foreground" : "font-medium",
          )}
        >
          {collapsed ? tidyText(clause.text) : heading}
        </span>
        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform group-hover/clause:text-foreground",
            collapsed && "-rotate-90",
          )}
          aria-hidden
        />
      </button>

      <div id={bodyId} hidden={collapsed} className="group/body mt-1.5 space-y-2 pl-6">
        {view === null ? (
          // A heading with nothing after it is already in the header.
          heading === null && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {clause.text}
            </p>
          )
        ) : showSteps && hasSteps(view) ? (
          <ReqSteps view={view} />
        ) : (
          // The button below does the same; this makes the whole area a target.
          <div
            data-opens-steps={canShowSteps || undefined}
            className={cn(canShowSteps && "cursor-pointer")}
            onClick={(event) => {
              if (
                canShowSteps &&
                !(event.target as Element).closest("button") &&
                window.getSelection()?.isCollapsed !== false
              ) {
                setShowSteps(true);
              }
            }}
          >
            <ReqBlock view={view} />
          </div>
        )}

        {progress?.evidence && (
          <p className={cn("text-xs", progress.evidence.warning ? "font-medium text-destructive" : "text-muted-foreground")}>
            {progress.evidence.text}
          </p>
        )}

        {showHint && progress?.evidence && !progress.evidence.warning && (
          <p className="text-[11px] text-muted-foreground">
            Verify any remaining conditions before marking this requirement complete.
          </p>
        )}
        {showHint && !progress?.evidence && (
          <p className="text-[11px] text-muted-foreground">
            We can&apos;t check this one for you. Mark it done yourself once you
            have.
          </p>
        )}

        <div className="-ml-1.5 flex flex-wrap items-center gap-3">
          {progress && (
            <OverrideToggle
              checked={manual}
              onToggle={() => onToggleOverride(progress.overrideKey)}
            />
          )}
          {canShowSteps && (
            <button
              type="button"
              onClick={() => setShowSteps((current) => !current)}
              className="inline-flex items-center gap-1.5 rounded-full px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors group-has-[[data-opens-steps]:hover]/body:text-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <ListTree className="size-3.5" aria-hidden />
              {showSteps ? "Show compact" : "Show steps"}
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

function OverrideToggle({
  checked,
  onToggle,
}: {
  checked: boolean;
  onToggle: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={onToggle}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-1.5 py-0.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        checked
          ? "text-emerald-700 dark:text-emerald-400"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      <span
        className={cn(
          "inline-flex size-3.5 items-center justify-center rounded-[4px] border transition-colors",
          checked
            ? "border-emerald-500 bg-emerald-500 text-white"
            : "border-border",
        )}
      >
        <Check
          className={cn("size-2.5", checked ? "opacity-100" : "opacity-0")}
          strokeWidth={3}
        />
      </span>
      {checked ? "Marked done" : "Mark done"}
    </button>
  );
}

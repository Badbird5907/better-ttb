import * as React from "react";

import type { RequisiteKind } from "@/lib/requisites/ast";
import type { EligibilityStatus } from "@/lib/requisites/eligibility-types";
import { sanitizeHtml, stripHtml } from "@/lib/sanitize";
import { Button } from "@/components/ui/button";

import { StatusBadge } from "./eligibility-summary";
import { CourseChip, RequisiteNotes, RequisiteTree } from "./requisite-tree";
import { linkedOfferings, type CourseCheck } from "./rule-view";

interface RequisiteViewProps {
  title: string;
  html: string | null;
  kind: RequisiteKind;
  check: CourseCheck | null;
  sourceAvailable?: boolean;
  action?: React.ReactNode;
  hideEmpty?: boolean;
  onOpenCourse?: ((code: string) => void) | undefined;
}

export function RequisiteView({
  title, html, kind, check, sourceAvailable, action, hideEmpty, onOpenCourse,
}: RequisiteViewProps) {
  const parsed = check?.requirements[kind];
  const status = check && kind !== "recprep" ? check.result[kind].status : undefined;
  const isEmpty = !parsed?.root && !parsed?.notes.length && !stripHtml(html);
  if (hideEmpty && isEmpty) return null;

  return (
    <RequisiteSection
      action={action}
      title={title}
      html={html}
      status={status}
      notes={parsed?.notes}
      isEmpty={isEmpty}
      available={check?.requirements.sourceAvailable ?? sourceAvailable ?? false}
    >
      {check && parsed && parsed.confidence !== "none" && (parsed.root || parsed.notes.length > 0) && (
        <div className="space-y-2">
          {parsed.root && (
            <RequisiteTree
              path={[check.course.code]}
              completed={check.context.completed}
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
  action,
  children,
}: {
  title: string;
  html: string | null;
  isEmpty: boolean;
  available?: boolean;
  notes?: string[] | undefined;
  status?: EligibilityStatus | undefined;
  action?: React.ReactNode;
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
        {action && <div className="ml-auto">{action}</div>}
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

const DEPENDENT_CAP = 12;

export function RequiredBy({
  check: { course: { code }, graph, context },
  onOpenCourse,
}: {
  check: CourseCheck;
  onOpenCourse: ((code: string) => void) | undefined;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const dependents = React.useMemo(
    () => linkedOfferings(graph, code, context).map((course) => course.code).sort(),
    [graph, code, context],
  );

  if (dependents.length === 0) {
    return null;
  }

  const visible = expanded ? dependents : dependents.slice(0, DEPENDENT_CAP);
  const remaining = dependents.length - visible.length;

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">
        Required by{" "}
        <span className="font-normal text-muted-foreground">{dependents.length}</span>
      </h3>
      <div className="flex flex-wrap items-center gap-1.5">
        {visible.map((dependent) => (
          <CourseChip
            key={dependent}
            code={dependent}
            completed={context.completed}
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
    </section>
  );
}

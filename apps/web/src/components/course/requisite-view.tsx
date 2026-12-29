import * as React from "react";

import type { ParsedRequisite } from "@/lib/requisites/ast";
import type { RequisiteGraph } from "@/lib/requisites/graph";
import { extractCourseCodes, parseRequisite } from "@/lib/requisites/parse";
import { sanitizeHtml } from "@/lib/sanitize";
import { Button } from "@/components/ui/button";
import { CourseChip, OptionList, RequisiteTree } from "./requisite-tree";

const DEPENDENT_CAP = 12;

interface RequisiteViewProps {
  title: string;
  /** The course these requirements belong to. */
  code: string;
  html: string | null;
  graph: RequisiteGraph | null;
  onOpenCourse?: ((code: string) => void) | undefined;
  /** List the course codes without any all-of / one-of structure. */
  flat?: boolean;
  /** Render nothing, instead of "None listed", when there is no requirement. */
  hideEmpty?: boolean;
  /** Extra control for the card header. */
  action?: React.ReactNode;
}

export function RequisiteView({
  title,
  code,
  html,
  graph,
  onOpenCourse,
  flat = false,
  hideEmpty = false,
  action,
}: RequisiteViewProps) {
  const [showOriginal, setShowOriginal] = React.useState(false);
  const parsed = React.useMemo(() => parseRequisite(html), [html]);
  const sanitized = React.useMemo(() => sanitizeHtml(html), [html]);
  const hasHtml = sanitized.length > 0;

  const flatCodes = React.useMemo(
    () => (flat ? extractCourseCodes(html) : []),
    [flat, html],
  );

  // Empty requirement: nothing structural, nothing to note.
  const isEmpty =
    !hasHtml ||
    (parsed.root === null &&
      parsed.notes.length === 0 &&
      (!flat || flatCodes.length === 0));

  if (isEmpty) {
    if (hideEmpty) {
      return null;
    }

    return (
      <section className="rounded-md border p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{title}</h3>
          {action}
        </div>
        <p className="text-sm text-muted-foreground">None listed</p>
      </section>
    );
  }

  // Whether we can offer a structured view at all.
  const canRenderStructured = flat
    ? flatCodes.length > 0
    : parsed.confidence !== "none" || parsed.root !== null;

  const showStructured = canRenderStructured && !showOriginal;

  return (
    <section className="rounded-md border p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <div className="flex items-center gap-1">
          {hasHtml && canRenderStructured && (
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
          {action}
        </div>
      </div>

      {showStructured ? (
        flat ? (
          <FlatRequisiteBody
            codes={flatCodes}
            notes={parsed.notes}
            graph={graph}
            onOpenCourse={onOpenCourse}
          />
        ) : (
          <StructuredRequisiteBody
            code={code}
            parsed={parsed}
            sanitized={sanitized}
            graph={graph}
            onOpenCourse={onOpenCourse}
          />
        )
      ) : (
        <OriginalHtml sanitized={sanitized} />
      )}
    </section>
  );
}

function StructuredRequisiteBody({
  code,
  parsed,
  sanitized,
  graph,
  onOpenCourse,
}: {
  code: string;
  parsed: ParsedRequisite;
  sanitized: string;
  graph: RequisiteGraph | null;
  onOpenCourse: ((code: string) => void) | undefined;
}) {
  // No parsed structure (confidence "none" with content, or no graph): fall back
  // to the sanitized original.
  if (parsed.confidence === "none" || parsed.root === null) {
    if (parsed.root !== null || parsed.notes.length === 0) {
      return <OriginalHtml sanitized={sanitized} />;
    }
    // root === null but there are notes: show only the notes.
    return <RequisiteNotes notes={parsed.notes} />;
  }

  return (
    <div className="space-y-2">
      <RequisiteTree
        node={parsed.root}
        graph={graph}
        onOpenCourse={onOpenCourse}
        path={[code]}
      />
      <RequisiteNotes notes={parsed.notes} />
    </div>
  );
}

function FlatRequisiteBody({
  codes,
  notes,
  graph,
  onOpenCourse,
}: {
  codes: string[];
  notes: string[];
  graph: RequisiteGraph | null;
  onOpenCourse: ((code: string) => void) | undefined;
}) {
  return (
    <div className="space-y-2">
      <OptionList
        group={{ type: "or", children: codes.map((code) => ({ type: "course", code })) }}
        graph={graph}
        renderOption={(node) =>
          node.type === "course" && (
            <CourseChip
              code={node.code}
              graph={graph}
              onOpenCourse={onOpenCourse}
            />
          )
        }
      />
      <RequisiteNotes notes={notes} />
    </div>
  );
}

function OriginalHtml({ sanitized }: { sanitized: string }) {
  return (
    <div
      className="text-sm leading-6 text-muted-foreground [&_a]:text-primary"
      dangerouslySetInnerHTML={{ __html: sanitized }}
    />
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

/** Courses that list `code` as a prerequisite. */
export function RequiredBy({
  code,
  graph,
  onOpenCourse,
}: {
  code: string;
  graph: RequisiteGraph;
  onOpenCourse: ((code: string) => void) | undefined;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const dependents = React.useMemo(
    () =>
      (graph.edgesFrom.get(code) ?? [])
        .filter((edge) => edge.kind === "prereq")
        .map((edge) => edge.to)
        .sort((a, b) => a.localeCompare(b)),
    [graph, code],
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

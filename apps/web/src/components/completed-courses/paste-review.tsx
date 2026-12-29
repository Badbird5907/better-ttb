import { Check } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CourseLabel } from "./course-label";
import type { CourseOutcome, ImportEntry, ImportQuestion } from "./parse";
import { pluralize } from "./utils";

const UNMATCHED_LIMIT = 8;

const OUTCOME_LABELS: Readonly<Record<CourseOutcome, string | null>> = {
  passed: null,
  failed: "Not passed",
  dropped: "Dropped",
  "in-progress": "No final grade yet",
};

const QUESTION_LABELS: Readonly<Record<ImportQuestion, string>> = {
  "credit-only": "CR",
  extra: "EXT",
  "fall-or-failed": "Fall or failed?",
  unclear: "Did you pass?",
};

/** What was recognised in pasted or typed text, to check before adding it. */
export function PasteReview({
  entries,
  unmatched,
  namesByCode,
  isSelected,
  onSelectedChange,
  onConfirm,
  onCancel,
}: {
  entries: readonly ImportEntry[];
  unmatched: readonly string[];
  namesByCode: ReadonlyMap<string, string>;
  isSelected: (entry: ImportEntry) => boolean;
  onSelectedChange: (entry: ImportEntry, selected: boolean) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const selected = entries.filter(isSelected);
  const newCount = selected.filter((entry) => entry.kind === "new").length;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex shrink-0 items-center gap-1">
        <p role="status" className="min-w-0 flex-1 text-sm">
          Found {pluralize(entries.length, "course")}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="pointer-coarse:h-10"
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          className="pointer-coarse:h-10"
          disabled={selected.length === 0}
          onClick={onConfirm}
        >
          {selected.some((entry) => entry.previousGrade !== undefined)
            ? "Save changes"
            : selected.length > 0 && newCount === 0
              ? `Add ${pluralize(selected.length, "grade")}`
              : `Add ${pluralize(newCount, "course")}`}
        </Button>
      </div>

      <div className="-mx-2 min-h-0 overflow-y-auto">
        {unmatched.length > 0 && (
          <p className="px-2 pb-2 text-sm text-muted-foreground">
            Didn&apos;t recognise {unmatched.slice(0, UNMATCHED_LIMIT).join(", ")}
            {unmatched.length > UNMATCHED_LIMIT &&
              ` and ${unmatched.length - UNMATCHED_LIMIT} more`}
            . Try the full code, like CSC148H1.
          </p>
        )}
        {reviewNotes(entries, unmatched).map((note) => (
          <p key={note} className="px-2 pb-2 text-sm text-muted-foreground">
            {note}
          </p>
        ))}
        <ul aria-label="Courses found">
          {entries.map((entry) => (
            <li key={entry.code}>
              <ReviewRow
                entry={entry}
                name={namesByCode.get(entry.code) ?? null}
                selected={isSelected(entry)}
                onSelectedChange={(next) => onSelectedChange(entry, next)}
              />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** What the student has to decide or check before adding these courses. */
function reviewNotes(
  entries: readonly ImportEntry[],
  unmatched: readonly string[],
): string[] {
  const asks = (question: ImportQuestion) =>
    entries.some((entry) => entry.kind === "new" && entry.question === question);

  return [
    unmatched.some((code) => /\*|\d{4}/.test(code)) &&
      "Graduate codes and unspecified transfer credits can't be added, so those credits aren't counted.",
    asks("credit-only") &&
      "CR courses count toward credits and breadth, but usually not toward a program. Adding one counts it for all three, so they start unticked.",
    asks("extra") &&
      "Extra (EXT) courses may count toward a program, but not toward your degree credits. Adding one counts it for both, so they start unticked.",
    asks("unclear") &&
      "Some results are unclear. Tick the courses you passed to add them without a mark.",
    asks("fall-or-failed") &&
      "An F on its own can mean the Fall term or a failing grade. Tick the courses you passed.",
    entries.some((entry) => entry.kind === "new" && entry.typedAs) &&
      "Short codes are completed from this year's timetable. Check that each one is the course you took.",
  ].filter((note) => note !== false);
}

function ReviewRow({
  entry,
  name,
  selected,
  onSelectedChange,
}: {
  entry: ImportEntry;
  name: string | null;
  selected: boolean;
  onSelectedChange: (selected: boolean) => void;
}) {
  const added = entry.kind === "added";
  const detail = added
    ? "Added"
    : [
        entry.question ? QUESTION_LABELS[entry.question] : OUTCOME_LABELS[entry.outcome],
        entry.grade === null
          ? null
          : entry.previousGrade !== undefined
            ? `Replace ${entry.previousGrade}% with ${entry.grade}%`
            : `${entry.kind === "grade" ? "Add " : ""}${entry.grade}%`,
      ]
        .filter(Boolean)
        .join(", ");

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={added || selected}
      disabled={added}
      className="flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left outline-none enabled:hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset pointer-coarse:py-2.5"
      onClick={() => onSelectedChange(!selected)}
    >
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-sm",
          !added && "border border-muted-foreground",
          selected && "border-primary bg-primary text-primary-foreground",
          added && "text-muted-foreground",
        )}
      >
        {(added || selected) && <Check className="size-3" />}
      </span>
      <span className="min-w-0 flex-1">
        <CourseLabel code={entry.code} name={name ?? "Not in the current catalog"} />
        {!added && entry.rowText && (
          <span className="block text-xs wrap-anywhere whitespace-pre-line text-muted-foreground">
            {entry.rowText}
          </span>
        )}
      </span>
      {detail && (
        <span className="shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">
          {detail}
        </span>
      )}
    </button>
  );
}

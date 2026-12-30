import { passedCourses } from "@/lib/passed-courses";
import { X } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Command, CommandInput } from "@/components/ui/command";
import { useActivePlan } from "@/lib/use-active-plan";
import { useCatalogForSessions } from "@/lib/use-catalog";
import { cn } from "@/lib/utils";
import { useCatalogStore } from "@/stores/catalog";
import { useCompletedCoursesStore } from "@/stores/completed-courses";
import { useTermStore } from "@/stores/term";
import { CompletedCoursesList, type RemovedCourses } from "./list";
import {
  isCourseList,
  parseCourseText,
  planImport,
  type ImportEntry,
} from "./parse";
import { PasteReview } from "./paste-review";
import { SearchResults } from "./search-results";
import {
  formatCredits,
  pluralize,
  totalCredits,
  useCreditWeights,
  useCourseNamesByCode,
} from "./utils";

const RECENT_MS = 1500;
const NO_CODES: ReadonlySet<string> = new Set();

// A later paste can raise a proposed retake mark while the review is open.
function choiceKey(entry: ImportEntry): string {
  return entry.previousGrade === undefined
    ? entry.code
    : `${entry.code}:${entry.previousGrade}:${entry.grade}`;
}

/** "Added 2 courses. Replaced 1 grade." */
function importSummary(saved: readonly ImportEntry[]): string {
  const added = saved.filter((entry) => entry.kind === "new").length;
  const replaced = saved.filter((entry) => entry.previousGrade !== undefined).length;
  const filled = saved.length - added - replaced;

  return [
    added > 0 && `Added ${pluralize(added, "course")}.`,
    filled > 0 && `Added ${pluralize(filled, "grade")}.`,
    replaced > 0 && `Replaced ${pluralize(replaced, "grade")}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Self-contained completed-courses editor. One box both searches and accepts a
 * pasted list or transcript; the space below shows matches, what was found in
 * the text, or the courses already added. Embeddable anywhere (header dialog,
 * degree page): it loads the active plan's catalog on its own and falls back to
 * typed course codes when there isn't one.
 */
export function CompletedCoursesManager({ className }: { className?: string }) {
  useCatalogForSessions(useActivePlan().sessions);

  const completed = useCompletedCoursesStore((state) => state.courses);
  const setCourse = useCompletedCoursesStore((state) => state.setCourse);
  const removeCourse = useCompletedCoursesStore((state) => state.removeCourse);
  const clearAll = useCompletedCoursesStore((state) => state.clearAll);
  const catalogReady = useCatalogStore((state) => state.catalog !== null);
  const namesByCode = useCourseNamesByCode();
  const faculty = useTermStore((state) => state.faculty);

  // Completed courses are persisted to localStorage, so the server render has
  // none of them; hold the list back until after hydration.
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  const inputRef = React.useRef<HTMLInputElement>(null);
  const resultRef = React.useRef<HTMLDivElement>(null);
  const [query, setQuery] = React.useState("");
  // Held apart from the query: an input drops the line breaks that separate
  // one transcript row from the next.
  const [pasted, setPasted] = React.useState<string | null>(null);
  const [choices, setChoices] = React.useState<Record<string, boolean>>({});
  const [removed, setRemoved] = React.useState<RemovedCourses | null>(null);
  const [recent, setRecent] = React.useState(NO_CODES);
  const [announcement, setAnnouncement] = React.useState("");

  React.useEffect(() => {
    if (recent.size === 0) {
      return;
    }

    const timeout = window.setTimeout(() => setRecent(NO_CODES), RECENT_MS);

    return () => window.clearTimeout(timeout);
  }, [recent]);

  const parsed = React.useMemo(
    () => parseCourseText(pasted ?? query, namesByCode, faculty),
    [faculty, namesByCode, pasted, query],
  );
  const reviewing = pasted !== null || isCourseList(parsed);
  const searching = !reviewing && query.trim() !== "";
  const entries = reviewing ? planImport(parsed.courses, completed) : [];

  function isSelected(entry: ImportEntry): boolean {
    return (
      entry.kind !== "added" && (choices[choiceKey(entry)] ?? entry.selectedByDefault)
    );
  }

  function resetInput() {
    setQuery("");
    setPasted(null);
    setChoices({});
  }

  function showAdded(codes: readonly string[], message: string) {
    resetInput();
    setRecent(new Set(codes));
    setAnnouncement(message);
    // A single removal is old news once something is added. Clearing everything
    // stays undoable while the list is rebuilt.
    setRemoved((current) => (current?.all ? current : null));
  }

  function addFromSearch(code: string) {
    if (code in completed) {
      showAdded([code], `${code} is already added.`);
    } else {
      setCourse(code, null);
      showAdded([code], `Added ${code}.`);
    }

    inputRef.current?.focus();
  }

  function confirmReview() {
    const selected = entries.filter(isSelected);

    if (selected.length === 0) {
      return;
    }

    selected.forEach((entry) => setCourse(entry.code, entry.grade));
    showAdded(
      selected.map((entry) => entry.code),
      importSummary(selected),
    );
  }

  function handlePaste(event: React.ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData.getData("text");

    if (!isCourseList(parseCourseText(text, namesByCode, faculty))) {
      return;
    }

    event.preventDefault();

    const { selectionStart, selectionEnd, value } = event.currentTarget;
    const replacesAll = selectionStart === 0 && selectionEnd === value.length;

    setPasted(replacesAll && pasted === null ? text : `${pasted ?? query}\n${text}`);
    setQuery("");
  }

  function handleInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (reviewing && event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      confirmReview();
    }
  }

  function remove(code: string) {
    setRemoved({ courses: { [code]: completed[code] ?? null }, all: false });
    removeCourse(code);
    setAnnouncement(`Removed ${code}.`);
  }

  function clear() {
    setRemoved({ courses: completed, all: true });
    clearAll();
    setAnnouncement("Cleared all courses.");
  }

  function undo() {
    if (!removed) {
      return;
    }

    const restored = Object.entries(removed.courses).filter(
      ([code]) => !(code in completed),
    );

    restored.forEach(([code, grade]) => setCourse(code, grade));
    setRemoved(null);
    setAnnouncement(`Restored ${pluralize(restored.length, "course")}.`);

    if (removed.all) {
      resultRef.current?.focus();
    }
  }

  return (
    <div
      // Read by the dialog, so Escape empties the box before it closes anything.
      data-keeps-escape={reviewing || query !== "" || undefined}
      className={cn("flex min-h-0 flex-col gap-3", className)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && (reviewing || query !== "")) {
          resetInput();
          inputRef.current?.focus();
        }
      }}
    >
      <Command
        shouldFilter={false}
        loop
        className={cn(
          "h-auto gap-2 overflow-visible rounded-none bg-transparent",
          searching ? "min-h-0" : "shrink-0",
        )}
      >
        <div className="relative shrink-0 rounded-md border border-input shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 dark:bg-input/30 [&_[data-slot=command-input-wrapper]]:border-0 pointer-coarse:[&_[data-slot=command-input-wrapper]]:h-11">
          <CommandInput
            ref={inputRef}
            value={query}
            placeholder="Search, or paste a transcript"
            aria-label="Add completed courses. Search, or paste a list or transcript."
            className="pr-6 text-base md:text-sm"
            onValueChange={(value) => {
              setQuery(value);
              setPasted(null);
              setChoices({});
            }}
            onPaste={handlePaste}
            onKeyDown={handleInputKeyDown}
          />
          {query !== "" && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="absolute inset-y-0 right-1 my-auto size-7 text-muted-foreground pointer-coarse:size-10"
              onClick={() => {
                resetInput();
                inputRef.current?.focus();
              }}
            >
              <X />
              <span className="sr-only">Clear search</span>
            </Button>
          )}
        </div>
        {searching && <SearchResults query={query} onSelect={addFromSearch} />}
      </Command>

      <p role="status" className="sr-only">
        {announcement}
      </p>

      {!searching && (
        <div
          ref={resultRef}
          tabIndex={-1}
          className="flex min-h-0 flex-col outline-none"
        >
          {reviewing ? (
            <PasteReview
              entries={entries}
              unmatched={parsed.unmatched}
              namesByCode={namesByCode}
              isSelected={isSelected}
              onSelectedChange={(entry, selected) =>
                setChoices((current) => ({ ...current, [choiceKey(entry)]: selected }))
              }
              onConfirm={() => {
                confirmReview();
                resultRef.current?.focus();
              }}
              onCancel={() => {
                resetInput();
                resultRef.current?.focus();
              }}
            />
          ) : (
            mounted && (
              <CompletedCoursesList
                namesByCode={namesByCode}
                catalogReady={catalogReady}
                recent={recent}
                removed={removed}
                onRemove={remove}
                onClear={clear}
                onUndo={undo}
              />
            )
          )}
        </div>
      )}
    </div>
  );
}

/** "6 courses, 3.0 credits", for the heading beside the editor. */
export function CompletedCoursesTotal() {
  const weights = useCreditWeights();
  const courses = useCompletedCoursesStore((state) => state.courses);
  const codes = Object.keys(passedCourses(courses));

  return codes.length === 0
    ? null
    : `${pluralize(codes.length, "course")}, ${formatCredits(totalCredits(codes, weights))} credits`;
}

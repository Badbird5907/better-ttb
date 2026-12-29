import { PASS_MARK } from "@/lib/passed-courses";
import { X } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  useCompletedCoursesStore,
  type CompletedCourseGrade,
} from "@/stores/completed-courses";
import { CourseName } from "./course-label";
import { pluralize } from "./utils";

/** Courses just taken off the list, kept with their grades so undo is exact. */
export interface RemovedCourses {
  courses: Readonly<Record<string, CompletedCourseGrade>>;
  /** Cleared together, rather than removed one at a time. */
  all: boolean;
}

/** Hidden until the row is hovered or focused, except where nothing hovers. */
const QUIET_IN_ROW =
  "[@media(hover:hover)]:group-[:not(:hover):not(:focus-within)]/row:opacity-0";

/** Completed courses in code order, which keeps each subject together. */
export function CompletedCoursesList({
  namesByCode,
  catalogReady,
  recent,
  removed,
  onRemove,
  onClear,
  onUndo,
}: {
  namesByCode: ReadonlyMap<string, string>;
  catalogReady: boolean;
  /** Briefly tinted and scrolled to, to show where an added course went. */
  recent: ReadonlySet<string>;
  removed: RemovedCourses | null;
  onRemove: (code: string) => void;
  onClear: () => void;
  onUndo: () => void;
}) {
  const courses = useCompletedCoursesStore((state) => state.courses);
  const listRef = React.useRef<HTMLDivElement>(null);
  const [restored, setRestored] = React.useState<string | null>(null);
  const footnoteId = React.useId();

  React.useEffect(() => {
    const [first] = [...recent].sort();
    const list = listRef.current;
    const row = first
      ? list?.querySelector<HTMLElement>(`[data-code="${first}"]`)
      : null;

    // Only this list scrolls. Moving the page as well would push the search
    // box away while courses are being entered one after another.
    if (list && row && list.scrollHeight > list.clientHeight) {
      const top =
        row.getBoundingClientRect().top - list.getBoundingClientRect().top;

      if (top < 0 || top + row.offsetHeight > list.clientHeight) {
        list.scrollTop += top - list.clientHeight / 3;
      }
    }
  }, [recent]);

  const removedCode =
    removed && !removed.all ? (Object.keys(removed.courses)[0] ?? null) : null;
  const count = Object.keys(courses).length;
  const codes = Object.keys(courses);

  if (removedCode !== null && !(removedCode in courses)) {
    codes.push(removedCode);
  }

  codes.sort((left, right) => left.localeCompare(right));

  function undo() {
    setRestored(removedCode);
    onUndo();
  }

  return (
    <div ref={listRef} className="@container -mx-2 min-h-0 overflow-y-auto">
      {removed?.all && (
        <UndoRow
          message={`Cleared ${pluralize(Object.keys(removed.courses).length, "course")}`}
          undoLabel="Undo clearing all courses"
          onUndo={undo}
        />
      )}

      {codes.length === 0 ? (
        <div className="space-y-2 px-2 py-1 text-sm text-muted-foreground">
          <p>
            Add the courses you&apos;ve passed to see which requirements and
            prerequisites you&apos;ve met.
          </p>
          <p>
            To add them all at once, copy your academic history from ACORN and
            paste it above. Grades come along too.
          </p>
        </div>
      ) : (
        <>
          <ul aria-label="Completed courses">
            {codes.map((code) => (
              <li key={code} data-code={code}>
                {code in courses ? (
                  <CourseRow
                    code={code}
                    name={
                      namesByCode.get(code) ??
                      (catalogReady ? "Not in the current catalog" : null)
                    }
                    grade={courses[code] ?? null}
                    recent={recent.has(code)}
                    autoFocusRemove={code === restored}
                    footnoteId={footnoteId}
                    onRemove={() => onRemove(code)}
                  />
                ) : (
                  <UndoRow
                    message={`Removed ${code}`}
                    undoLabel={`Undo removing ${code}`}
                    onUndo={undo}
                  />
                )}
              </li>
            ))}
          </ul>
          <div className="flex items-start justify-between gap-4 px-2 pt-2 pb-0.5 text-xs text-muted-foreground">
            <p id={footnoteId}>
              Grades are optional. Marks below {PASS_MARK}% don&apos;t count toward requirements or credits.
            </p>
            {count > 1 && (
              <button
                type="button"
                className="-my-1 shrink-0 rounded-sm py-1 underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:-my-3 pointer-coarse:py-3"
                onClick={onClear}
              >
                Clear all
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function CourseRow({
  code,
  name,
  grade,
  recent,
  autoFocusRemove,
  footnoteId,
  onRemove,
}: {
  code: string;
  name: string | null;
  grade: CompletedCourseGrade;
  recent: boolean;
  autoFocusRemove: boolean;
  footnoteId: string;
  onRemove: () => void;
}) {
  return (
    <div
      className={cn(
        // Narrow, the name gets a line of its own so it isn't squeezed by the
        // controls; wide, everything shares one line.
        "group/row grid grid-cols-[minmax(0,1fr)_auto_auto] items-start gap-x-1 rounded-md px-2 py-0.5 text-sm leading-5 transition-colors duration-500 hover:bg-muted/50 hover:duration-0 @md:grid-cols-[5.25rem_minmax(0,1fr)_auto_auto]",
        recent && "bg-muted [&_.text-muted-foreground]:text-foreground",
      )}
    >
      <span className="py-1 font-medium tabular-nums pointer-coarse:py-2.5">{code}</span>
      <span className="order-last col-span-full -mt-1 pb-1 text-muted-foreground pointer-coarse:-mt-2.5 pointer-coarse:pb-2 @md:order-none @md:col-span-1 @md:mt-0 @md:py-1 pointer-coarse:@md:py-2.5">
        <CourseName code={code} name={name} />
        {grade !== null && grade < PASS_MARK && <span className="ml-1 font-medium text-destructive">No credit</span>}
      </span>
      <GradeInput code={code} grade={grade} describedBy={footnoteId} />
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        autoFocus={autoFocusRemove}
        className={cn(
          "-mr-1 size-7 text-muted-foreground pointer-coarse:size-10",
          QUIET_IN_ROW,
        )}
        onClick={onRemove}
      >
        <X />
        <span className="sr-only">Remove {code}</span>
      </Button>
    </div>
  );
}

/**
 * Reads as plain text until it's hovered or focused. Saves on every keystroke,
 * so closing the dialog mid-edit can't lose a grade; Escape puts it back and
 * Enter goes on to the next course.
 */
function GradeInput({
  code,
  grade,
  describedBy,
}: {
  code: string;
  grade: CompletedCourseGrade;
  describedBy: string;
}) {
  const setCourse = useCompletedCoursesStore((state) => state.setCourse);
  const [draft, setDraft] = React.useState<string | null>(null);
  const [gradeOnFocus, setGradeOnFocus] = React.useState(grade);
  const editing = draft !== null;
  const changed = editing && grade !== gradeOnFocus;

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const next = event.target.value.replace(/[^\d.]/g, "");
    const value = Number(next);

    if (Number.isNaN(value) || value > 100) {
      return;
    }

    setDraft(next);
    setCourse(code, /\d/.test(next) ? value : null);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.currentTarget
        .closest("li")
        ?.nextElementSibling?.querySelector("input")
        ?.focus();
    } else if (event.key === "Escape" && changed) {
      setCourse(code, gradeOnFocus);
      setDraft(gradeText(gradeOnFocus));
    }
  }

  return (
    <input
      type="text"
      inputMode="decimal"
      enterKeyHint="next"
      autoComplete="off"
      value={draft ?? (grade === null ? "" : `${grade}%`)}
      placeholder={editing ? "%" : "Add grade"}
      aria-label={`Grade for ${code}, in percent`}
      aria-describedby={describedBy}
      data-keeps-escape={changed || undefined}
      className={cn(
        "h-7 w-[4.75rem] shrink-0 rounded-md border border-transparent bg-transparent px-1.5 pb-0.5 text-right text-sm tabular-nums outline-none transition-colors placeholder:text-xs placeholder:text-muted-foreground hover:border-input focus:border-ring focus:ring-[3px] focus:ring-ring/50 pointer-coarse:h-10 pointer-coarse:focus:text-base",
        grade === null && !editing && QUIET_IN_ROW,
      )}
      onFocus={(event) => {
        const input = event.currentTarget;
        setGradeOnFocus(grade);
        setDraft(gradeText(grade));
        // After the click has placed its caret. Selecting also focuses, so skip
        // it if focus has already moved on.
        requestAnimationFrame(() => {
          if (document.activeElement === input) {
            input.select();
          }
        });
      }}
      onBlur={() => setDraft(null)}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
    />
  );
}

function gradeText(grade: CompletedCourseGrade): string {
  return grade === null ? "" : String(grade);
}

/** Takes the place of what was removed. Focused, since the button that did it is gone. */
function UndoRow({
  message,
  undoLabel,
  onUndo,
}: {
  message: string;
  undoLabel: string;
  onUndo: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 px-2 py-0.5 text-sm text-muted-foreground">
      {message}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        autoFocus
        aria-label={undoLabel}
        className="-mr-1 h-7 px-2 text-foreground pointer-coarse:h-10"
        onClick={onUndo}
      >
        Undo
      </Button>
    </div>
  );
}

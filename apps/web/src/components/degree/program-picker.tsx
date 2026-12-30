import type { DegreeProgram } from "@better-ttb/shared";
import { Check, Plus, Search } from "lucide-react";
import * as React from "react";

import {
  admissionsSuspended,
  buildProgramIndex,
  countProgramsByType,
  filterPrograms,
  PROGRAM_TYPES,
  type ProgramTypeFilter,
} from "@/lib/degree/filter";
import {
  CURRENT_CALENDAR,
  calendarLabel,
  facultyCatalog,
  focusCodes,
  programKey,
  programYear,
  type CalendarYear,
} from "@/lib/degree/calendar";
import { loadProgramCatalog, useProgramCatalog } from "@/lib/degree/use-programs";
import { useDegreePlanStore } from "@/stores/degree";
import { FACULTY_LABELS, type Faculty } from "@/stores/term";
import { CalendarSelect } from "./calendar-select";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCredits, PROGRAM_TYPE_LABELS, programKind } from "./program-meta";

/** Rendering more than this many rows makes typing feel laggy. */
const RESULT_LIMIT = 50;

const ENGINEERING_FILTERS: readonly ProgramTypeFilter[] = ["all", "engineering", "major", "minor", "certificate"];
const TYPE_FILTERS: readonly ProgramTypeFilter[] = ["all", ...PROGRAM_TYPES];

/**
 * Search over one calendar edition. Filtering is done by hand (rather than
 * with cmdk) so the result list can be capped and scored — see
 * `@/lib/degree/filter`.
 */
export function ProgramPicker({
  faculty,
  selectedIds,
  onAdd,
  autoFocus = false,
  listClassName,
  className,
}: {
  faculty: Faculty;
  selectedIds: readonly string[];
  onAdd: (program: DegreeProgram) => void;
  autoFocus?: boolean | undefined;
  listClassName?: string | undefined;
  className?: string | undefined;
}): React.ReactElement {
  const [year, setYear] = React.useState<CalendarYear>(CURRENT_CALENDAR);
  const engineering = faculty === "APSC";
  const edition = facultyCatalog(faculty, year);
  const { status, catalog } = useProgramCatalog(edition);
  const index = React.useMemo(
    () => (catalog ? buildProgramIndex(catalog.programs) : null),
    [catalog],
  );
  const [query, setQuery] = React.useState("");
  const searchRef = React.useRef<HTMLInputElement>(null);
  const [type, setType] = React.useState<ProgramTypeFilter>("all");

  // Typing stays responsive even while the program scan re-runs.
  const deferredQuery = React.useDeferredValue(query);

  const counts = React.useMemo(
    () => (index === null ? null : countProgramsByType(index, deferredQuery)),
    [index, deferredQuery],
  );

  const { matches, total } = React.useMemo(
    () =>
      index === null
        ? { matches: [] as DegreeProgram[], total: 0 }
        : filterPrograms(index, deferredQuery, type, RESULT_LIMIT),
    [index, deferredQuery, type],
  );

  const selected = React.useMemo(
    () => new Map(selectedIds.map((id) => [programKey(id), id])),
    [selectedIds],
  );
  const setYearForProgram = useDegreePlanStore((state) => state.setProgramYear);

  return (
    <div className={cn("flex min-h-0 flex-col gap-2", className)}>
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        {faculty !== "ARTSC" ? (
          <a
            className="text-xs font-medium underline underline-offset-4"
            href={`https://${edition}.calendar.utoronto.ca/`}
            target="_blank"
            rel="noopener noreferrer"
          >
            {calendarLabel(CURRENT_CALENDAR)} {FACULTY_LABELS[faculty]} Calendar
          </a>
        ) : (
          <CalendarSelect year={year} onChange={setYear} />
        )}
        {year !== CURRENT_CALENDAR && (
          <span className="text-[11px] text-muted-foreground">Archived programs</span>
        )}
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={searchRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={engineering ? "Search Engineering programs" : "Search programs, like “cs major”"}
          className="h-9 pl-8"
          disabled={status !== "ready"}
          autoFocus={autoFocus}
          aria-label="Search degree programs"
        />
      </div>

      <div className="flex flex-wrap gap-1">
        {(engineering ? ENGINEERING_FILTERS : TYPE_FILTERS).map((value) => {
          const active = value === type;
          const count = counts?.[value] ?? 0;

          return (
            <button
              key={value}
              type="button"
              aria-pressed={active}
              disabled={status !== "ready"}
              onClick={() => setType(value)}
              className={cn(
                "rounded-md px-2 py-1 text-xs font-medium transition-colors disabled:opacity-50",
                active
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground",
                counts !== null && count === 0 && !active && "opacity-40",
              )}
            >
              {value === "all" ? "All" : PROGRAM_TYPE_LABELS[value]}
              {counts !== null && (
                <span className="ml-1 tabular-nums opacity-70">{count}</span>
              )}
            </button>
          );
        })}
      </div>

      <div
        className={cn(
          "min-h-0 overflow-y-auto rounded-md border",
          listClassName ?? "max-h-72",
        )}
      >
        {status === "loading" && (
          <div className="space-y-2 p-2">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        )}

        {status === "error" && (
          <p className="p-3 text-xs text-muted-foreground">
            Couldn’t load this calendar.{" "}
            <button
              type="button"
              className="underline underline-offset-2"
              onClick={() => void loadProgramCatalog(edition).catch(() => {})}
            >
              Try again
            </button>
          </p>
        )}

        {status === "ready" && matches.length === 0 && (
          <p className="p-3 text-xs text-muted-foreground">
            No {type === "all" ? "" : `${PROGRAM_TYPE_LABELS[type].toLowerCase()} `}programs
            {deferredQuery.trim() && ` match “${deferredQuery.trim()}”`} in this calendar.{" "}
            {(type !== "all" || query !== "") && (
              <button
                type="button"
                className="underline underline-offset-2"
                onClick={() => {
                  setQuery("");
                  setType("all");
                  // This button goes away, and losing focus would close the popover.
                  searchRef.current?.focus();
                }}
              >
                Clear filters
              </button>
            )}
          </p>
        )}

        {matches.map((program) => {
          // A shared focus may be saved from a year that listed it by code.
          const saved = [programKey(program.id), ...focusCodes(program)]
            .map((key) => selected.get(key))
            .find(Boolean);
          return (
            <ProgramRow
              key={program.id}
              program={program}
              added={saved === program.id}
              switching={!!saved && saved !== program.id}
              onAdd={() => (saved ? setYearForProgram(saved, year, program.id) : onAdd(program))}
            />
          );
        })}
      </div>

      {status === "ready" && total > matches.length && (
        <p className="text-[11px] text-muted-foreground">
          Showing {matches.length} of {total}. Keep typing to narrow.
        </p>
      )}
    </div>
  );
}

function ProgramRow({
  program,
  added,
  switching,
  onAdd,
}: {
  program: DegreeProgram;
  added: boolean;
  switching: boolean;
  onAdd: () => void;
}): React.ReactElement {
  const totalCredits = program.completion?.totalCredits ?? null;
  // UTM and UTSC publish Arts and Science versions of a program under one name.
  const fullName = [program.name, programKind(program)].filter(Boolean).join(", ");
  const action = switching ? `Use ${calendarLabel(programYear(program.id))}` : "Add";

  return (
    <div className="flex items-center gap-2 border-b px-3 py-2 last:border-b-0 hover:bg-accent/50">
      <div className="min-w-0 flex-1">
        {/* Streams often differ only in the last words, so names wrap. */}
        <p className="text-sm font-medium wrap-anywhere">{program.name}</p>
        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          {admissionsSuspended(program) && (
            <span className="font-medium text-foreground">Admissions suspended</span>
          )}
          {!program.name.includes(PROGRAM_TYPE_LABELS[program.type]) && (
            <span>{PROGRAM_TYPE_LABELS[program.type]}</span>
          )}
          {program.degree !== null && (
            <span className="capitalize">{program.degree}</span>
          )}
          {totalCredits !== null && (
            <span className="tabular-nums">{formatCredits(totalCredits)} cr</span>
          )}
          {program.sections.length > 0 && (
            <span className="truncate">{program.sections.join(" · ")}</span>
          )}
        </div>
      </div>

      {/* Deliberately not `disabled`: disabling the focused button inside the
          picker popover would drop focus and dismiss it mid-search. */}
      <button
        type="button"
        aria-disabled={added}
        onClick={() => {
          if (!added) {
            onAdd();
          }
        }}
        aria-label={added ? `${fullName} added` : `${action} ${fullName}`}
        className={cn(
          "inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors",
          added
            ? "text-emerald-700 dark:text-emerald-400"
            : "text-muted-foreground hover:bg-secondary hover:text-foreground",
        )}
      >
        {added ? <Check className="size-3" /> : !switching && <Plus className="size-3" />}
        {added ? "Added" : action}
      </button>
    </div>
  );
}

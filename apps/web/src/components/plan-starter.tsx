import type { DegreeProgram } from "@better-ttb/shared";
import { BookOpen, CalendarPlus, FileUp, MousePointer2, Upload } from "lucide-react";
import * as React from "react";

import { AcornGuide } from "@/components/acorn-guide";
import { CohortReview } from "@/components/engsci-cohort";
import { useSetupWrite } from "@/components/first-visit";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { matchAcornTimetable } from "@/lib/acorn-import";
import { isEngineeringProgram } from "@/lib/degree/calendar";
import { buildCurriculumPlan, curriculumYears } from "@/lib/degree/engineering-plan";
import { cohortLectures, type CohortLecture } from "@/lib/engsci-cohort";
import {
  courseAppliesToTerm,
  pinnedKey,
  planSelectedFromTimetableSections,
  sectionConflictsWithPlan,
  selectedSectionsFromPlan,
} from "@/lib/timetable";
import { useActivePlan, useCoursesByKey } from "@/lib/use-active-plan";
import { catalogSessionsMatchPlan, useCatalogForSessions } from "@/lib/use-catalog";
import { cn } from "@/lib/utils";
import { useCatalogStore } from "@/stores/catalog";
import { createPlan, usePlanStore, type PinnedCourse } from "@/stores/plan";
import { useTermStore } from "@/stores/term";

export type PlanSource = "acorn" | "curriculum";
export type SetupMethod = PlanSource | "blank";
const METHODS = [
  { id: "blank", label: "Start from scratch", Icon: CalendarPlus },
  { id: "acorn", label: "Import my timetable", Icon: FileUp },
  { id: "curriculum", label: "Use my program curriculum", Icon: BookOpen },
] as const;
export const selectClass = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm font-normal focus-visible:outline-2 focus-visible:outline-ring";
const TERMS = { F: "Fall", S: "Winter", Y: "Full year" };
const MAX_FILE_SIZE = 5 * 1024 * 1024;

type PlanStarterProps = {
  program: DegreeProgram | null;
  onFinish: (created: boolean, year: number | undefined) => void;
} & (
  | { source: PlanSource }
  | { source?: never; method: SetupMethod; onMethodChange: (method: SetupMethod) => void }
);

export function PlanStarter(props: PlanStarterProps) {
  const { program, source, onFinish } = props;
  const mode = props.source ?? props.method;
  const write = useSetupWrite();
  const savedYear = useTermStore((state) => state.engineeringYear);
  const years = program && isEngineeringProgram(program.id) ? curriculumYears(program) : [];
  const [year, setYear] = React.useState(
    savedYear && years.includes(savedYear) ? savedYear : years[0],
  );

  function finish(created: boolean) {
    if (year) write(() => useTermStore.getState().setEngineeringYear(year));
    onFinish(created, year);
  }

  return (
    <div className="grid min-w-0 gap-5">
      {year && (
        <label className={source ? "grid gap-2 text-sm font-medium" : "mx-auto flex items-center gap-3 text-sm font-medium"}>
          Year of study
          <select className={cn(selectClass, !source && "w-auto")} value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {years.map((value) => <option key={value} value={value}>Year {value}</option>)}
          </select>
        </label>
      )}
      {!source && (
        <fieldset className="mx-auto flex w-full min-w-0 flex-col gap-1 rounded-xl bg-muted p-1 sm:w-fit sm:flex-row">
          <legend className="sr-only">How would you like to start?</legend>
          {METHODS.map(({ id, label, Icon }) => (id !== "curriculum" || year) && (
            <label key={id} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground has-checked:bg-background has-checked:text-foreground has-checked:shadow-sm has-focus-visible:ring-2 has-focus-visible:ring-ring sm:justify-center">
              <input type="radio" className="sr-only" name="method" value={id} checked={mode === id} onChange={() => props.onMethodChange(id)} />
              <Icon aria-hidden className="size-4 shrink-0" /> {label}
            </label>
          ))}
        </fieldset>
      )}
      {mode === "blank" && (
        <>
          <div className="grid justify-items-center gap-4 py-4 text-center">
            <div aria-hidden className="relative grid w-44 grid-cols-5 gap-1 rounded-xl border bg-muted/50 p-2 shadow-xs">
              {["M", "T", "W", "T", "F"].map((day, i) => (
                <div key={i} className="grid gap-1 text-xs font-medium text-muted-foreground">
                  {day}
                  {[0, 1, 2].map((row) => (
                    <div key={row} className={`h-5 rounded-sm border ${i === 3 && row === 1 ? "border-sky-500 bg-sky-400/30" : "bg-background"}`} />
                  ))}
                </div>
              ))}
              <MousePointer2 className="absolute top-15 left-29 size-6 fill-foreground stroke-background drop-shadow-sm" />
            </div>
            <p className="max-w-sm text-pretty text-sm text-muted-foreground">
              Choose courses and sections yourself, or let the timetable generator find a schedule that fits.
            </p>
          </div>
          <DialogFooter>
            <Button type="button" className="min-w-28" size="lg" onClick={() => finish(false)}>Submit</Button>
          </DialogFooter>
        </>
      )}
      {mode !== "blank" && (
        <ReviewPlan
          key={mode}
          curriculum={mode === "curriculum" && program && year ? { program, year } : null}
          welcome={!source}
          onFinish={() => finish(true)}
        />
      )}
    </div>
  );
}

function AcornInput({ reviewing, onChange }: {
  reviewing: boolean;
  onChange: (text: string) => void;
}) {
  const [fileName, setFileName] = React.useState("");
  const [error, setError] = React.useState("");
  const [reading, setReading] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const paste = React.useRef<HTMLTextAreaElement>(null);
  const input = React.useRef<HTMLInputElement>(null);

  async function readFile(file: File) {
    onChange("");
    if (paste.current) paste.current.value = "";
    setError("");
    if (file.size > MAX_FILE_SIZE || !/\.ics$/i.test(file.name)) {
      setError("Choose an .ics calendar file up to 5 MB.");
      return;
    }
    setReading(true);
    try {
      const text = await file.text();
      if (!/^BEGIN:VCALENDAR\s*$/im.test(text.trim())) {
        setError("This file doesn’t look like a calendar. Try pasting your courses instead.");
        return;
      }
      setFileName(file.name);
      onChange(text);
    } catch {
      setError("Couldn’t read this file. Try pasting your courses instead.");
    } finally {
      setReading(false);
    }
  }

  return (
    <div className="ph-no-capture ph-mask grid min-w-0 content-start gap-3 text-sm md:col-start-2 md:row-start-1">
      <h3 className="text-base font-semibold">
        <span className={reviewing ? "md:hidden" : undefined}>2. </span>Import your courses
      </h3>
      <input
        ref={input}
        hidden
        type="file"
        accept=".ics,text/calendar"
        aria-label="ACORN calendar file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void readFile(file);
        }}
      />
      {fileName ? (
        <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-1">
          <span className="truncate">{fileName}</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => {
            setFileName("");
            onChange("");
          }}>Remove</Button>
        </div>
      ) : (
        <>
          <button
            type="button"
            disabled={reading}
            onClick={() => input.current?.click()}
            onDragOver={(event) => {
              event.preventDefault();
              if (!reading) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              const files = event.dataTransfer.files;
              if (reading) return;
              if (files.length === 1 && files[0]) void readFile(files[0]);
              else setError("Drop one .ics file at a time.");
            }}
            className={`grid min-h-28 cursor-pointer place-content-center justify-items-center gap-1 rounded-lg border border-dashed p-3 transition-colors hover:border-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring [&>*]:pointer-events-none ${dragging ? "border-foreground bg-accent" : "border-muted-foreground/60"}`}
          >
            <Upload aria-hidden className="mb-1 size-5" />
            <span className="font-medium">{reading ? "Reading calendar…" : "Choose ACORN calendar (.ics)"}</span>
            <span className="text-xs text-muted-foreground">or drop the file here · 5 MB max</span>
          </button>
          <label className="grid gap-1.5">
            Or paste courses and sections
            <textarea
              ref={paste}
              className="min-h-20 w-full resize-y rounded-md border border-input bg-transparent p-2 font-mono text-base placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring sm:text-sm"
              placeholder={"ECE244H1 F LEC0101 PRA0101\nCSC108H1 S LEC0201"}
              maxLength={100000}
              disabled={reading}
              spellCheck={false}
              onChange={(event) => {
                setError("");
                onChange(event.target.value);
              }}
            />
          </label>
        </>
      )}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <p className="text-xs text-muted-foreground">
        Your file or pasted text stays in this browser. Only the courses and sections you save become part of your plan.
      </p>
    </div>
  );
}

function ReviewPlan({ curriculum, welcome, onFinish }: {
  curriculum: { program: DegreeProgram; year: number } | null;
  welcome: boolean;
  onFinish: () => void;
}) {
  const write = useSetupWrite();
  const [text, setText] = React.useState("");
  const { sessions } = useActivePlan();
  useCatalogForSessions(sessions);
  const catalog = useCatalogStore((s) => s.catalog);
  const status = useCatalogStore((s) => s.status);
  const matches = catalog && catalogSessionsMatchPlan(catalog.sessions.join(","), sessions);
  const program = curriculum?.program;
  const year = curriculum?.year;
  const result = React.useMemo(() => {
    if (!matches || status !== "ready") return null;
    if (program && year) {
      const { pins, warnings } = buildCurriculumPlan(program, year, catalog.courses);
      return { entries: pins.map((pin) => ({ pin, missing: [] })), warnings };
    }
    return text.trim() ? matchAcornTimetable(text, catalog.courses) : null;
  }, [catalog, matches, program, status, text, year]);

  const review = result && (
    <PlanReview
      key={JSON.stringify([year, result.entries])}
      entries={result.entries}
      warnings={result.warnings}
      curriculum={program?.id}
      welcome={welcome}
      onSave={(pins) => {
        if (useCatalogStore.getState().catalog !== catalog) return;
        write(() => usePlanStore.getState().importPlan({
          ...createPlan(program ? `${program.name} · Year ${year}` : "ACORN timetable", sessions),
          pinned: pins,
        }));
        const { term, setTerm } = useTermStore.getState();
        if (pins.length && !pins.some((pin) => courseAppliesToTerm(pin.sectionCode, term))) {
          write(() => setTerm(term === "fall" ? "winter" : "fall"));
        }
        onFinish();
      }}
    />
  );

  return (
    <>
      {!curriculum && (
        <div className="grid min-w-0 items-start gap-5 md:grid-cols-2 md:gap-x-9">
          <div className={result ? "md:hidden" : undefined}><AcornGuide /></div>
          <AcornInput reviewing={!!result} onChange={setText} />
          {result && review}
        </div>
      )}
      {status === "error" || status === "empty" || (status === "ready" && !matches) ? (
        <p role="alert" className="text-sm">
          Couldn’t load the course catalog for this plan.{" "}
          <button type="button" className="underline" onClick={() => void useCatalogStore.getState().loadCatalog(sessions)}>
            Retry
          </button>
        </p>
      ) : status !== "ready" && <p role="status" className="text-sm">Loading courses…</p>}
      {curriculum && review}
      {!result && (
        <DialogFooter>
          <Button type="button" size="lg" className="min-w-28" disabled>{welcome ? "Submit" : "Create plan"}</Button>
        </DialogFooter>
      )}
    </>
  );
}

function PlanReview({ entries, warnings, curriculum, welcome, onSave }: {
  entries: { pin: PinnedCourse; missing: string[] }[];
  warnings: string[];
  curriculum: string | undefined;
  welcome: boolean;
  onSave: (pins: PinnedCourse[]) => void;
}) {
  const [excluded, setExcluded] = React.useState<string[]>([]);
  const [lecture, setLecture] = React.useState<CohortLecture | null>(null);
  const courses = useCoursesByKey();
  const split = curriculum === "AEESCBASE" ? cohortLectures(entries.map(({ pin }) => pin), courses) : [];
  const assignments = new Map(split.map((pin) => [
    pin, lecture ? { ...pin, chosen: { ...pin.chosen, LEC: lecture } } : pin,
  ]));
  const reviewed = lecture
    ? entries.map(({ pin, missing }) => ({ pin: assignments.get(pin) ?? pin, missing }))
    : entries;
  const pins = reviewed.map(({ pin }) => pin).filter((pin) => !excluded.includes(pinnedKey(pin)));
  const plan = useActivePlan();
  const selected = planSelectedFromTimetableSections(
    selectedSectionsFromPlan({ ...plan, pinned: pins }, courses),
  );
  const notes = new Set(warnings);
  for (const [index, item] of selected.entries()) {
    const conflict = sectionConflictsWithPlan(item.section, item.sectionCode, "", selected.slice(0, index));
    if (conflict) notes.add(`${item.courseCode} ${item.section.name} overlaps ${conflict.courseCode} ${conflict.section.name}.`);
  }
  return (
    <>
      <section className={cn("grid min-w-0 content-start gap-2", !curriculum && "md:row-start-1")}>
        <h3 className="text-sm font-medium" aria-live="polite">
          {entries.length ? `${pins.length} of ${entries.length} courses selected` :
            curriculum ? "This year needs manual choices. Start with an empty plan." : "No matching courses found."}
        </h3>
        {entries.length > 0 && (
          <>
            <p className="text-xs text-muted-foreground">
              {curriculum
                ? "Review the required courses. Generate fills in sections left on Auto."
                : "Check these against ACORN. Generate keeps matched sections fixed and fills in Auto choices."}
            </p>
            {split.length > 0 && <CohortReview lectures={[...assignments.values()]} onChange={setLecture} />}
            {!curriculum && <CohortReview lectures={cohortLectures(pins, courses)} />}
            <div className="max-h-52 overflow-y-auto rounded-md border">
              {reviewed.map(({ pin, missing }) => {
                const key = pinnedKey(pin);
                const chosen = Object.values(pin.chosen).filter(Boolean);
                return (
                  <label key={key} className="flex cursor-pointer items-start gap-2 border-b p-2 text-sm last:border-b-0">
                    <input
                      type="checkbox"
                      className="mt-1 accent-foreground"
                      checked={!excluded.includes(key)}
                      onChange={(event) => setExcluded(event.target.checked ? excluded.filter((k) => k !== key) : [...excluded, key])}
                    />
                    <span className="grid min-w-0 gap-0.5">
                      <span className="font-medium">{pin.courseCode} · {TERMS[pin.sectionCode]}</span>
                      <span className="truncate text-xs text-muted-foreground">{courses.get(key)?.name}</span>
                      <span className="text-xs">
                        {chosen.length ? chosen.join(" · ") : "Auto"}
                        {!!chosen.length && !!missing.length && ` · Auto: ${missing.join(", ")}`}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </>
        )}
        {notes.size > 0 && (
          <ul className="max-h-32 list-disc space-y-1 overflow-y-auto pl-4 text-xs text-muted-foreground">
            {[...notes].map((note) => <li key={note}>{note}</li>)}
          </ul>
        )}
      </section>
      <DialogFooter className="items-center gap-2 md:col-span-full [&_button]:max-sm:w-full">
        <span className="text-xs text-muted-foreground">Creates a separate plan.</span>
        <Button type="button" size="lg" className="min-w-28" disabled={!pins.length && (!curriculum || entries.length > 0)} onClick={() => onSave(pins)}>
          {welcome ? "Submit" : "Create plan"}
        </Button>
      </DialogFooter>
    </>
  );
}

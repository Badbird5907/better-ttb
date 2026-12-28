import type { DegreeProgram } from "@better-ttb/shared";
import { Upload } from "lucide-react";
import * as React from "react";

import { useSetupWrite } from "@/components/first-visit";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { matchAcornTimetable } from "@/lib/acorn-import";
import { isEngineeringProgram } from "@/lib/degree/calendar";
import { buildCurriculumPlan, curriculumYears } from "@/lib/degree/engineering-plan";
import {
  courseAppliesToTerm,
  pinnedKey,
  planSelectedFromTimetableSections,
  sectionConflictsWithPlan,
  selectedSectionsFromPlan,
} from "@/lib/timetable";
import { useActivePlan, useCoursesByKey } from "@/lib/use-active-plan";
import { catalogSessionsMatchPlan, useCatalogForSessions } from "@/lib/use-catalog";
import { useCatalogStore } from "@/stores/catalog";
import { createPlan, usePlanStore, type PinnedCourse } from "@/stores/plan";
import { useTermStore } from "@/stores/term";

export type PlanSource = "acorn" | "curriculum";
export const selectClass = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm font-normal focus-visible:outline-2 focus-visible:outline-ring";
const TERMS = { F: "Fall", S: "Winter", Y: "Full year" };
const MAX_FILE_SIZE = 5 * 1024 * 1024;

export function PlanStarter({
  program,
  source,
  onFinish,
}: {
  program: DegreeProgram | null;
  source?: PlanSource;
  onFinish: (created: boolean) => void;
}) {
  const [mode, setMode] = React.useState<PlanSource | "blank">(source ?? "blank");
  const write = useSetupWrite();
  const savedYear = useTermStore((state) => state.engineeringYear);
  const years = program && isEngineeringProgram(program.id) ? curriculumYears(program) : [];
  const [year, setYear] = React.useState(
    savedYear && years.includes(savedYear) ? savedYear : years[0],
  );

  function finish(created: boolean) {
    if (year) write(() => useTermStore.getState().setEngineeringYear(year));
    onFinish(created);
  }

  return (
    <>
      {year && (
        <label className="grid min-w-0 gap-2 text-sm font-medium">
          Year of study
          <select className={selectClass} value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {years.map((value) => <option key={value} value={value}>Year {value}</option>)}
          </select>
        </label>
      )}
      {!source && (
        <label className="grid min-w-0 gap-2 text-sm font-medium">
          How would you like to start?
          <select
            className={selectClass}
            value={mode}
            onChange={(e) => setMode(e.target.value as typeof mode)}
          >
            <option value="blank">Start from scratch</option>
            <option value="acorn">Import my timetable</option>
            {year && <option value="curriculum">Use my program curriculum</option>}
          </select>
        </label>
      )}
      {mode === "blank" ? (
        <DialogFooter>
          <Button type="button" onClick={() => finish(false)}>Submit</Button>
        </DialogFooter>
      ) : (
        <ReviewPlan
          key={mode}
          curriculum={mode === "curriculum" && program && year ? { program, year } : null}
          welcome={!source}
          onFinish={() => finish(true)}
        />
      )}
    </>
  );
}

function AcornInput({ onChange }: { onChange: (text: string) => void }) {
  const [fileName, setFileName] = React.useState("");
  const [error, setError] = React.useState("");
  const [reading, setReading] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  const paste = React.useRef<HTMLTextAreaElement>(null);

  async function readFile(file: File) {
    onChange("");
    setError("");
    if (paste.current) paste.current.value = "";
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
    <div className="ph-no-capture ph-mask grid min-w-0 gap-2 text-sm">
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
          <Button type="button" variant="outline" disabled={reading} onClick={() => input.current?.click()}>
            <Upload />{reading ? "Reading calendar…" : "Choose ACORN calendar (.ics)"}
          </Button>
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

  return (
    <>
      {!curriculum && <AcornInput onChange={setText} />}
      {status === "error" || status === "empty" || (status === "ready" && !matches) ? (
        <p role="alert" className="text-sm">
          Couldn’t load the course catalog for this plan.{" "}
          <button type="button" className="underline" onClick={() => void useCatalogStore.getState().loadCatalog(sessions)}>
            Retry
          </button>
        </p>
      ) : status !== "ready" && <p role="status" className="text-sm">Loading courses…</p>}
      {result ? (
        <PlanReview
          key={JSON.stringify([year, result.entries])}
          entries={result.entries}
          warnings={result.warnings}
          curriculum={!!curriculum}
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
      ) : (
        <DialogFooter>
          <Button type="button" disabled>{welcome ? "Submit" : "Create plan"}</Button>
        </DialogFooter>
      )}
    </>
  );
}

function PlanReview({ entries, warnings, curriculum, welcome, onSave }: {
  entries: { pin: PinnedCourse; missing: string[] }[];
  warnings: string[];
  curriculum: boolean;
  welcome: boolean;
  onSave: (pins: PinnedCourse[]) => void;
}) {
  const [excluded, setExcluded] = React.useState<string[]>([]);
  const courses = useCoursesByKey();
  const pins = entries.map(({ pin }) => pin).filter((pin) => !excluded.includes(pinnedKey(pin)));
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
      <section className="grid min-w-0 gap-2">
        <h3 className="text-sm font-medium" aria-live="polite">
          {entries.length ? `${pins.length} of ${entries.length} courses selected` :
            curriculum ? "This year needs manual choices. Start with an empty plan." : "No matching courses found."}
        </h3>
        {entries.length > 0 && (
          <>
            <p className="text-xs text-muted-foreground">
              {curriculum
                ? "Review the required courses. Use Generate to choose sections in the new plan."
                : "Check these against ACORN. Generate keeps matched sections fixed and fills in Auto choices."}
            </p>
            <div className="max-h-52 overflow-y-auto rounded-md border">
              {entries.map(({ pin, missing }) => {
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
      <DialogFooter className="items-center gap-2">
        <span className="text-xs text-muted-foreground">Creates a separate plan.</span>
        <Button type="button" disabled={!pins.length && (!curriculum || entries.length > 0)} onClick={() => onSave(pins)}>
          {welcome ? "Submit" : "Create plan"}
        </Button>
      </DialogFooter>
    </>
  );
}

import { unavoidableClashes } from "@better-ttb/generator";
import type { Course, Section } from "@better-ttb/shared";
import { CalendarSearch, GitBranchPlus, Plus, Search, X } from "lucide-react";
import * as React from "react";

import { ElectiveSuggestions, SectionLines, sectionSelections, withSections } from "@/components/timetable/elective-suggestions";
import { MinorStep } from "@/components/timetable/minor-step";
import { WeekGrid } from "@/components/timetable/WeekGrid";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { programCatalogKey } from "@/lib/degree/calendar";
import { electiveCategories, electiveList, listElectives, type ElectiveOption } from "@/lib/degree/elective-options";
import { electivePrefs, finderElectives, rememberAdded, setNoMinor } from "@/lib/degree/elective-prefs";
import { isMinor, minorConditions } from "@/lib/degree/minors";
import { useProgramCatalogs } from "@/lib/degree/use-programs";
import { sectionTitle } from "@/lib/meeting-notes";
import { createScheduleFitFinder, unavoidableOverlapNote } from "@/lib/schedule-fit";
import { TERM_LABELS, TERMS } from "@/lib/term";
import {
  activeMeetingsForTerm,
  buildTermBlocks,
  courseAppliesToTerm,
  courseKey,
  pinnedKey,
  planSelectedFromTimetableSections,
  selectedSectionsFromPlan,
  unscheduledReason,
  type Term,
} from "@/lib/timetable";
import { useActivePlan, useCoursesByKey } from "@/lib/use-active-plan";
import { useCatalogStore } from "@/stores/catalog";
import { useDegreePlanStore } from "@/stores/degree";
import { usePlanStore, type SectionSelection } from "@/stores/plan";
import { FACULTY_LABELS, useTermStore } from "@/stores/term";

export function ElectiveFinder() {
  const [open, setOpen] = React.useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="max-sm:size-8 max-sm:p-0"
          aria-label="Find electives that fit"
          title="Find electives that fit"
        >
          <CalendarSearch />
          <span className="hidden sm:inline">Find electives</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[92dvh] max-w-[calc(100%-1rem)] flex-col gap-0 overflow-y-auto p-0 sm:max-w-4xl">
        <FinderContent onAdded={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

const findAny = createScheduleFitFinder([]);

function FinderContent({ onAdded }: { onAdded: () => void }) {
  const term = useTermStore((state) => state.term);
  const faculty = useTermStore((state) => state.faculty);
  const plan = useActivePlan();
  const courses = useCoursesByKey();
  const status = useCatalogStore((state) => state.status);
  const ids = useDegreePlanStore((state) => state.selectedPrograms);
  const unpin = usePlanStore((state) => state.unpin);
  const updatePlanPrefs = usePlanStore((state) => state.updatePlanPrefs);
  const catalogs = useProgramCatalogs(ids.map(programCatalogKey));
  const programs = React.useMemo(
    () => ids.flatMap((id) =>
      catalogs.get(programCatalogKey(id))?.catalog?.programs.find((program) => program.id === id) ?? []),
    [catalogs, ids],
  );
  const failed = ids.some((id) => catalogs.get(programCatalogKey(id))?.status === "error");
  const loadingPrograms = !failed && programs.length < ids.length &&
    ids.some((id) => catalogs.get(programCatalogKey(id))?.status !== "ready");
  const minors = programs.filter(isMinor);

  const [askMinor, setAskMinor] = React.useState<boolean | null>(null);
  const [view, setView] = React.useState<"browse" | "suggest">("browse");
  const [message, setMessage] = React.useState("");
  // Wait for saved programs, so a student with a minor isn't asked again.
  const choosing = askMinor ?? (!loadingPrograms && !minors.length && !electivePrefs(plan).noMinor);

  const { pinned } = plan;
  const selected = React.useMemo(
    () => selectedSectionsFromPlan({ pinned } as typeof plan, courses),
    [pinned, courses],
  );
  const planned = React.useMemo(() => planSelectedFromTimetableSections(selected), [selected]);
  const added = finderElectives(plan).added;

  const assigned = selected.some(({ course }) => courseAppliesToTerm(course.sectionCode, term));
  const unknownTimes = selected.some(({ course, section }) =>
    TERMS.some((period) => courseAppliesToTerm(course.sectionCode, period) &&
      !activeMeetingsForTerm(section, period).length && unscheduledReason(section, period) === "TBA"),
  );
  const incomplete = plan.pinned.some((pin) => {
    const course = courses.get(pinnedKey(pin));
    return !course?.sections.length ||
      course.sections.some((section) => !pin.chosen[section.teachMethod]) ||
      Object.entries(pin.chosen).some(([method, name]) =>
        name && !course.sections.some((s) => s.teachMethod === method && s.name === name),
      );
  });

  return (
    <>
      <DialogHeader className="gap-1 border-b py-4 pr-10 pl-4 text-left sm:pl-5">
        <DialogTitle>Find electives</DialogTitle>
        <DialogDescription>
          {[TERM_LABELS[term], ...(programs.length ? programs.map(({ name }) => name) : [FACULTY_LABELS[faculty]])].join(" · ")}
          {!choosing && (
            <Button type="button" variant="link" size="xs" className="h-auto px-1.5" onClick={() => setAskMinor(true)}>
              {minors.length ? "Change minor" : "Add a minor"}
            </Button>
          )}
        </DialogDescription>
        {!choosing && courses.size > 0 && (!assigned || incomplete || unknownTimes) && (
          <p className="text-xs text-amber-800 dark:text-amber-300">
            {!assigned
              ? `No sections chosen for ${TERM_LABELS[term]} yet. Choose sections in Build to check for conflicts.`
              : "Only known times are checked. Auto, TBA and missing sections may still conflict."}
          </p>
        )}
        {failed && <p className="text-xs text-muted-foreground">Couldn’t load your programs, so their electives aren’t marked.</p>}
        {added.length > 0 && (
          <ul aria-label="Added from here" className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            <li>Added from here:</li>
            {plan.pinned.filter((pin) => added.includes(pinnedKey(pin))).map((pin) => (
              <li key={pinnedKey(pin)}>
                <Button
                  type="button" variant="outline" size="xs"
                  aria-label={`Remove ${pin.courseCode} from my plan`}
                  onClick={() => {
                    unpin(pin.courseCode, pin.sectionCode);
                    setMessage(`Removed ${pin.courseCode}.`);
                  }}
                >
                  {pin.courseCode} <X />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <p role="status" className="text-xs empty:hidden">{message}</p>
      </DialogHeader>
      {choosing ? (
        <MinorStep
          faculty={faculty}
          programs={programs}
          onDone={(hasMinor) => {
            updatePlanPrefs(plan.id, setNoMinor(!hasMinor));
            setAskMinor(false);
          }}
        />
      ) : (
        <>
          {faculty === "APSC" && (
            <div className="flex gap-1 border-b px-4 py-2 sm:px-5">
              {([["browse", "Browse"], ["suggest", "Suggest for me"]] as const).map(([value, label]) => (
                <Button
                  key={value} type="button" size="sm"
                  variant={view === value ? "secondary" : "ghost"}
                  aria-pressed={view === value}
                  onClick={() => setView(value)}
                >
                  {label}
                </Button>
              ))}
            </div>
          )}
          {faculty === "APSC" && view === "suggest" ? (
            <ElectiveSuggestions key={plan.id} programs={programs} selected={planned} onAdded={setMessage} />
          ) : (
            <Browse
              key={minors.map(({ id }) => id).join()}
              // Straight after choosing a minor, start with its courses.
              initialCategory={(askMinor === false && minors.at(-1)?.id) || ""}
              programs={programs} planned={planned} loading={!courses.size && status !== "empty"}
              failed={status === "error"}
              onAdded={(text, close) => {
                setMessage(text);
                if (close) onAdded();
              }}
            />
          )}
        </>
      )}
    </>
  );
}

type Program = Parameters<typeof electiveList>[0];

function Browse({ initialCategory, programs, planned, loading, failed, onAdded }: {
  initialCategory: string;
  programs: readonly Program[];
  planned: ReturnType<typeof planSelectedFromTimetableSections>;
  loading: boolean;
  failed: boolean;
  onAdded: (message: string, close?: boolean) => void;
}) {
  const term = useTermStore((state) => state.term);
  const faculty = useTermStore((state) => state.faculty);
  const plan = useActivePlan();
  const courses = useCoursesByKey();
  const [query, setQuery] = React.useState("");
  const [category, setCategory] = React.useState(initialCategory);
  const [selectedKey, setSelectedKey] = React.useState("");
  const [showBlocked, setShowBlocked] = React.useState(false);
  const [limit, setLimit] = React.useState(30);
  const search = React.useDeferredValue(query);

  const find = React.useMemo(() => createScheduleFitFinder(planned), [planned]);
  const lists = React.useMemo(() => programs.map(electiveList), [programs]);
  const categories = electiveCategories(faculty);
  const { pinned } = plan;
  const options = React.useMemo(
    () => listElectives({
      courses: courses.values(), term, faculty, lists,
      pinned: new Set(pinned.map((entry) => entry.courseCode)),
      fits: find, exists: findAny,
    }, search, category),
    [courses, term, faculty, lists, pinned, find, search, category],
  );
  const fitting = options.filter((option) => !option.blocked);
  const blocked = options.filter((option) => option.blocked);
  // A search is for something in particular, so say why it can't be added.
  const expanded = showBlocked || search.trim() !== "";
  const matches = expanded ? [...fitting, ...blocked] : fitting;
  const visible = matches.slice(0, limit);
  const current = visible.find(({ course }) => courseKey(course) === selectedKey) ?? visible[0];
  const conditions = programs.filter(isMinor).filter(({ id }) => !category || category === id || !lists.some((list) => list.id === category))
    .map((program) => {
      const { codes, notes, url } = minorConditions(program);
      const missing = loading ? [] : codes.filter((code) =>
        !courses.has(code + ":F") && !courses.has(code + ":S") && !courses.has(code + ":Y"));
      return { program, notes, url, missing };
    });
  const searchedCode = search.replace(/\s+/g, "").toUpperCase();
  const listedOnly = searchedCode.length >= 4 && !matches.length && conditions.find(({ missing }) =>
    missing.some(code => code.startsWith(searchedCode)));

  function resetResults() {
    setSelectedKey("");
    setLimit(30);
  }

  return (
    <div className="grid shrink-0 md:h-[min(34rem,65dvh)] md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="flex min-h-0 min-w-0 flex-col border-b p-4 md:overflow-y-auto md:border-r md:border-b-0">
        <div className="relative">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search electives by code or title"
            placeholder="Course code or title"
            className="pl-9"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              resetResults();
            }}
          />
        </div>
        <select
          aria-label="Elective category"
          className="mt-2 h-9 w-full shrink-0 truncate rounded-md border border-input bg-background px-2 text-sm shadow-xs focus-visible:outline-ring"
          value={category}
          onChange={(event) => {
            setCategory(event.target.value);
            resetResults();
          }}
        >
          <option value="">All electives</option>
          {lists.length > 0 && (
            <optgroup label="Your programs">
              {lists.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </optgroup>
          )}
          <optgroup label="Categories">
            {categories.map(([code, name]) => (
              <option key={code} value={code}>{faculty === "APSC" ? `${code} · ${name}` : name}</option>
            ))}
          </optgroup>
        </select>
        {conditions.map(({ program, url, notes, missing }) => (
          <details key={program.id} className="mt-2 text-xs text-muted-foreground">
            <summary className="cursor-pointer">Conditions for {program.name}</summary>
            <ul className="mt-1 list-disc space-y-1 pl-4">
              {missing.length > 0 && <li>The Faculty also lists {missing.join(", ")}. Check availability separately for these courses.</li>}
              {notes.map((note) => <li key={note}>{note}</li>)}
              <li>
                <a className="underline underline-offset-2" href={url} target="_blank" rel="noreferrer">Official requirements</a>
              </li>
            </ul>
          </details>
        ))}
        <p role="status" className="my-2 text-xs text-muted-foreground">
          {loading
            ? failed ? "Couldn’t load courses." : "Loading courses…"
            : fitting.length
            ? `${fitting.length} ${fitting.length === 1 ? "course fits" : "courses fit"}`
            : blocked.length
            ? "Nothing here fits right now."
            : listedOnly
            ? <>Listed for {listedOnly.program.name}, but missing from this catalogue.{" "}
              <a className="underline" href={listedOnly.url} target="_blank" rel="noreferrer">Check the Faculty list</a>.</>
            : "No matching courses. Try another category or search."}
        </p>
        <div key={`${category}:${search}`} className="max-h-40 overflow-y-auto md:max-h-none md:min-h-20 md:flex-1">
          {visible.map((option) => (
            <OptionRow
              key={courseKey(option.course)}
              option={option}
              active={option === current}
              onSelect={() => setSelectedKey(courseKey(option.course))}
            />
          ))}
          {matches.length > limit && (
            <Button type="button" variant="ghost" className="w-full" onClick={() => setLimit(limit + 30)}>
              Show more
            </Button>
          )}
          {!expanded && blocked.length > 0 && (
            <Button type="button" variant="ghost" size="sm" className="w-full text-muted-foreground" onClick={() => {
              setShowBlocked(true);
              setLimit(Math.max(limit, fitting.length + 30));
            }}>
              Show {blocked.length} that can’t be added now
            </Button>
          )}
        </div>
      </div>
      {!current ? (
        <div className="hidden place-items-center text-sm text-muted-foreground md:grid">
          Your week will appear here.
        </div>
      ) : current.blocked ? (
        <BlockedPreview key={courseKey(current.course)} option={current} term={term} onAdded={onAdded} />
      ) : (
        <SectionPreview
          key={`${plan.id}:${term}:${courseKey(current.course)}`}
          option={current}
          find={find}
          term={term}
          onAdded={onAdded}
        />
      )}
    </div>
  );
}

function OptionRow({ option: { course, types, lists, listed, blocked, full }, active, onSelect }: {
  option: ElectiveOption;
  active: boolean;
  onSelect: () => void;
}) {
  const faculty = useTermStore((state) => state.faculty);
  const tags = [...types.map((type) => type.replace("BR=", "Breadth ")), ...(lists.length ? ["Program"] : [])];
  const status = [blocked, !blocked && full && "Full", !listed && (faculty === "APSC" ? "Not on an elective list" : "Another campus or faculty")]
    .filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      aria-pressed={active}
      className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:bg-accent aria-pressed:text-accent-foreground"
      onClick={onSelect}
    >
      <span className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className={blocked ? "font-semibold text-muted-foreground" : "font-semibold"}>{course.code}</span>
        <span className="text-xs text-muted-foreground">{tags.join(" · ")}</span>
      </span>
      <span className={blocked ? "line-clamp-2 text-muted-foreground" : "line-clamp-2"}>{course.name}</span>
      {status && <span className="block text-xs text-amber-800 dark:text-amber-300">{status}</span>}
    </button>
  );
}

function CourseHeading({ option: { course, lists } }: { option: ElectiveOption }) {
  return (
    <div>
      <h3 className="text-sm font-medium">
        <span className="font-semibold">{course.code}</span> · {course.name}
      </h3>
      {lists.map(({ id, name, unofficial }) => (
        <p key={id} className="text-xs text-muted-foreground">
          {name}
          {unofficial?.has(course.code) && ": on the Faculty’s page but not in the calendar. Ask the program whether it counts."}
        </p>
      ))}
    </div>
  );
}

function BlockedPreview({ option, term, onAdded }: {
  option: ElectiveOption;
  term: Term;
  onAdded: (message: string) => void;
}) {
  const { course, blocked } = option;
  const plan = useActivePlan();
  const { pin, unpin, updatePlanPrefs } = usePlanStore.getState();
  const pins = plan.pinned.filter((entry) => entry.courseCode === course.code);
  // Required courses and the student's own pins are managed in the timetable.
  const { added } = finderElectives(plan);
  const removable = pins.filter((entry) => added.includes(pinnedKey(entry)));
  // Sections can still be sorted out in Build. A cancelled or closed course can't.
  const canPin = !pins.length && courseAppliesToTerm(course.sectionCode, term) &&
    blocked !== "Cancelled" && blocked !== "Closed for enrolment";

  return (
    <section aria-label="Elective preview" className="min-w-0 space-y-3 p-4 md:overflow-y-auto md:p-5">
      <CourseHeading option={option} />
      <p className="text-sm">{blocked}</p>
      {pins.length > removable.length && (
        <p className="text-xs text-muted-foreground">
          {removable.length ? "Another offering" : "It"} wasn’t added from here. You can remove it in your timetable.
        </p>
      )}
      {removable.map((entry) => (
        <Button
          key={pinnedKey(entry)} type="button" size="sm" variant="outline"
          onClick={() => {
            unpin(entry.courseCode, entry.sectionCode);
            onAdded(`Removed ${entry.courseCode}.`);
          }}
        >
          <X /> Remove from my plan{pins.length > 1 && ` (${{ F: "Fall", S: "Winter", Y: "Full year" }[entry.sectionCode]})`}
        </Button>
      ))}
      {canPin && (
        <>
          <p className="text-xs text-muted-foreground">You can add it without sections and sort them out in Build.</p>
          <Button
            type="button" size="sm" variant="outline"
            onClick={() => {
              pin(course.code, course.sectionCode);
              updatePlanPrefs(plan.id, rememberAdded([courseKey(course)]));
              onAdded(`Added ${course.code} without sections.`);
            }}
          >
            <Plus /> Add without sections
          </Button>
        </>
      )}
    </section>
  );
}

function SectionPreview({ option, find, term, onAdded }: {
  option: ElectiveOption;
  find: ReturnType<typeof createScheduleFitFinder>;
  term: Term;
  onAdded: (message: string, close?: boolean) => void;
}) {
  const { course } = option;
  const plan = useActivePlan();
  const courses = useCoursesByKey();
  const { chooseMany, createVariation, updatePlanPrefs } = usePlanStore.getState();
  const [previewTerm, setPreviewTerm] = React.useState(term);
  const [index, setIndex] = React.useState(0);
  const [limit, setLimit] = React.useState(30);
  const options = React.useMemo(() => {
    const options: Section[][] = [];
    for (const sections of find(course)) {
      options.push(sections.sort((a, b) => a.name.localeCompare(b.name)));
      if (options.length > limit) break;
    }
    return options;
  }, [course, find, limit]);
  const overlapsItself = React.useMemo(() => unavoidableClashes(course) > 0, [course]);
  const sections = options[index] ?? options[0]!;
  const selections: SectionSelection[] = sectionSelections(course, sections);
  const preview = withSections(plan, selections);
  const { blocks } = buildTermBlocks(selectedSectionsFromPlan(preview, courses), previewTerm);
  const muted = new Set(blocks.filter((block) => block.courseKey !== courseKey(course)).map((block) => block.sectionKey));

  function addVariation() {
    const variation = createVariation(plan.id, { selections });
    if (!variation) return;
    updatePlanPrefs(variation.id, rememberAdded([courseKey(course)]));
    onAdded("", true);
  }

  function add() {
    chooseMany(selections);
    updatePlanPrefs(plan.id, rememberAdded([courseKey(course)]));
    onAdded(`Added ${course.code}.`);
  }

  return (
    <section aria-label="Elective preview" className="min-w-0 space-y-3 p-4 md:overflow-y-auto md:p-5">
      <CourseHeading option={option} />
      {overlapsItself && (
        <p className="text-xs text-amber-800 dark:text-amber-300">
          {unavoidableOverlapNote([course.code])}
        </p>
      )}
      {options.length > 1 && (
        <div className="flex gap-2">
          <select
            aria-label="Compatible sections"
            value={options[index] ? index : 0}
            className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm shadow-xs focus-visible:outline-ring"
            onChange={(event) => setIndex(Number(event.target.value))}
          >
            {options.slice(0, limit).map((option, i) => (
              <option key={i} value={i}>{option.map(sectionTitle).join(" + ")}</option>
            ))}
          </select>
          {options.length > limit && (
            <Button type="button" size="sm" variant="outline" onClick={() => setLimit(limit + 30)}>
              Load more
            </Button>
          )}
        </div>
      )}
      {course.sectionCode === "Y" && (
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          Full year
          {TERMS.map((value) => (
            <Button
              key={value}
              type="button"
              size="xs"
              variant={value === previewTerm ? "secondary" : "ghost"}
              aria-pressed={value === previewTerm}
              onClick={() => setPreviewTerm(value)}
            >
              {TERM_LABELS[value]}
            </Button>
          ))}
        </div>
      )}
      <div aria-live="polite" className="space-y-1 text-xs">
        <SectionLines sections={sections} term={previewTerm} />
      </div>
      <div inert>
        <WeekGrid compact labelled blocks={blocks} mutedSectionKeys={muted} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-40 flex-1 text-xs text-muted-foreground">
          Check eligibility and seats on ACORN.
        </p>
        <Button type="button" size="sm" onClick={add}>
          <Plus /> Add to my plan
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={addVariation}>
          <GitBranchPlus /> Add as new variation
        </Button>
      </div>
    </section>
  );
}

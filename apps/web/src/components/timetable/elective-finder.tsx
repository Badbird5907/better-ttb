import { unavoidableClashes } from "@better-ttb/generator";
import {
  formatDay,
  isSectionFull,
  millisofdayToHHMM,
  type Course,
  type MeetingTime,
  type Section,
} from "@better-ttb/shared";
import { CalendarSearch, GitBranchPlus, Search } from "lucide-react";
import * as React from "react";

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
import { isEngineeringProgram, programKey } from "@/lib/degree/calendar";
import { programElectiveCodes } from "@/lib/degree/engineering-plan";
import { useProgramCatalogs } from "@/lib/degree/use-programs";
import { sectionTitle, sectionTopic } from "@/lib/meeting-notes";
import { createScheduleFitFinder, unavoidableOverlapNote } from "@/lib/schedule-fit";
import { ENGINEERING_ELECTIVES, getEngineeringElectives } from "@/lib/search";
import { TERM_LABELS, TERMS } from "@/lib/term";
import {
  activeMeetingsForTerm,
  buildTermBlocks,
  courseAppliesToTerm,
  courseKey,
  meetingRecurrenceLabel,
  pinnedKey,
  planSelectedFromTimetableSections,
  selectedSectionsFromPlan,
  unscheduledReason,
  type Term,
} from "@/lib/timetable";
import { useActivePlan, useCoursesByKey } from "@/lib/use-active-plan";
import { useCatalogStore } from "@/stores/catalog";
import { useDegreePlanStore } from "@/stores/degree";
import { chooseSection, usePlanStore } from "@/stores/plan";
import { useTermStore } from "@/stores/term";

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

function FinderContent({ onAdded }: { onAdded: () => void }) {
  const term = useTermStore((state) => state.term);
  const plan = useActivePlan();
  const courses = useCoursesByKey();
  const status = useCatalogStore((state) => state.status);
  const ids = useDegreePlanStore((state) => state.selectedPrograms);
  const hasProgram = ids.some(isEngineeringProgram);
  const calendar = useProgramCatalogs(hasProgram ? ["engineering"] : []).get("engineering");
  const programs = React.useMemo(() => {
    const selected = new Set(ids.filter(isEngineeringProgram).map(programKey));
    return (calendar?.catalog?.programs ?? [])
      .filter((program) => selected.has(program.id))
      .map((program) => ({ id: program.id, name: program.name, codes: programElectiveCodes(program) }))
      .filter((program) => program.codes.size > 0);
  }, [calendar, ids]);

  const [query, setQuery] = React.useState("");
  const [category, setCategory] = React.useState("");
  const [selectedKey, setSelectedKey] = React.useState("");
  const [limit, setLimit] = React.useState(30);

  const selected = React.useMemo(() => selectedSectionsFromPlan(plan, courses), [plan, courses]);
  const find = React.useMemo(
    () => createScheduleFitFinder(planSelectedFromTimetableSections(selected)),
    [selected],
  );
  const electives = React.useMemo(() => {
    const pinned = new Set(plan.pinned.map((entry) => entry.courseCode));
    const results = [];
    for (const course of courses.values()) {
      if (!courseAppliesToTerm(course.sectionCode, term) || pinned.has(course.code)) continue;
      const types = getEngineeringElectives(course);
      const lists = programs.filter((program) => program.codes.has(course.code));
      if ((!types.length && !lists.length) || find(course).next().done) continue;
      results.push({ course, types, lists });
    }
    return results.sort((a, b) => a.course.code.localeCompare(b.course.code));
  }, [courses, find, plan, programs, term]);

  const search = query.toLowerCase().replace(/\s+/g, "");
  const matches = electives.filter(({ course, types, lists }) =>
    (!category || types.includes(category) || lists.some(({ id }) => id === category)) &&
    `${course.code} ${course.name}`.toLowerCase().replace(/\s+/g, "").includes(search),
  );
  const visible = matches.slice(0, limit);
  const current = visible.find(({ course }) => courseKey(course) === selectedKey) ?? visible[0];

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

  function resetResults() {
    setSelectedKey("");
    setLimit(30);
  }

  return (
    <>
      <DialogHeader className="gap-1 border-b py-4 pr-10 pl-4 text-left sm:pl-5">
        <DialogTitle>Find electives that fit</DialogTitle>
        <DialogDescription>
          {TERM_LABELS[term]} · Engineering electives from Arts &amp; Science and Engineering.
        </DialogDescription>
        {courses.size > 0 && (!assigned || incomplete || unknownTimes) && (
          <p className="text-xs text-amber-800 dark:text-amber-300">
            {!assigned
              ? `No sections chosen for ${TERM_LABELS[term]} yet. Choose sections in Build to check for conflicts.`
              : "Only known times are checked. Auto, TBA and missing sections may still conflict."}
          </p>
        )}
      </DialogHeader>
      <div className="grid shrink-0 md:h-[min(34rem,70dvh)] md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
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
            {Object.entries(ENGINEERING_ELECTIVES).map(([code, name]) => (
              <option key={code} value={code}>{code} · {name}</option>
            ))}
            {programs.length > 0 && (
              <optgroup label="Your program electives">
                {programs.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </optgroup>
            )}
          </select>
          {hasProgram && calendar?.status === "error" && (
            <p className="mt-2 text-xs text-muted-foreground">Couldn’t load program electives.</p>
          )}
          <p role="status" className="my-2 text-xs text-muted-foreground">
            {!courses.size && status !== "empty"
              ? status === "error" ? "Couldn’t load courses." : "Loading courses…"
              : matches.length
              ? `${matches.length} ${matches.length === 1 ? "course" : "courses"}`
              : "No matching electives. Try another category or search."}
          </p>
          <div key={`${category}:${query}`} className="max-h-40 overflow-y-auto md:max-h-none md:min-h-20 md:flex-1">
            {visible.map(({ course, lists, types }) => (
              <button
                key={courseKey(course)}
                type="button"
                aria-pressed={course === current?.course}
                className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:bg-accent aria-pressed:text-accent-foreground"
                onClick={() => setSelectedKey(courseKey(course))}
              >
                <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <span className="font-semibold">{course.code}</span>
                  <span className="text-xs text-muted-foreground">
                    {[...types, ...(lists.length ? ["Program"] : [])].join(" · ")}
                  </span>
                </span>
                <span className="line-clamp-2">{course.name}</span>
              </button>
            ))}
            {matches.length > limit && (
              <Button type="button" variant="ghost" className="w-full" onClick={() => setLimit(limit + 30)}>
                Show more
              </Button>
            )}
          </div>
        </div>
        {current ? (
          <SectionPreview
            key={`${plan.id}:${term}:${courseKey(current.course)}`}
            course={current.course}
            lists={current.lists.map((program) => program.name)}
            find={find}
            term={term}
            onAdded={onAdded}
          />
        ) : (
          <div className="hidden place-items-center text-sm text-muted-foreground md:grid">
            Your week will appear here.
          </div>
        )}
      </div>
    </>
  );
}

function SectionPreview({ course, lists, find, term, onAdded }: {
  course: Course;
  lists: string[];
  find: ReturnType<typeof createScheduleFitFinder>;
  term: Term;
  onAdded: () => void;
}) {
  const plan = useActivePlan();
  const courses = useCoursesByKey();
  const createVariation = usePlanStore((state) => state.createVariation);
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
  const preview = sections.reduce(
    (plan, section) => chooseSection(plan, course.code, course.sectionCode, section.teachMethod, section.name),
    plan,
  );
  const { blocks } = buildTermBlocks(selectedSectionsFromPlan(preview, courses), previewTerm);
  const muted = new Set(blocks.filter((block) => block.courseKey !== courseKey(course)).map((block) => block.sectionKey));

  function addVariation() {
    const variation = createVariation(plan.id, {
      selections: sections.map((section) => ({
        courseCode: course.code,
        sectionCode: course.sectionCode,
        teachMethod: section.teachMethod,
        sectionName: section.name,
      })),
    });
    if (variation) onAdded();
  }

  return (
    <section aria-label="Elective preview" className="min-w-0 space-y-3 p-4 md:overflow-y-auto md:p-5">
      <div>
        <h3 className="text-sm font-medium">
          <span className="font-semibold">{course.code}</span> · {course.name}
        </h3>
        {lists.length > 0 && <p className="text-xs text-muted-foreground">{lists.join(" · ")}</p>}
      </div>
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
        {sections.map((section) => (
          <p key={section.name}>
            <span className="mr-2 font-medium">{section.name}</span>
            {sectionTopic(section) && <span className="mr-2">{sectionTopic(section)}</span>}
            <span className="text-muted-foreground">
              {activeMeetingsForTerm(section, previewTerm).map(meetingLabel).join(" · ") ||
                unscheduledReason(section, previewTerm)}
            </span>
            {isSectionFull(section) && <span className="ml-2">Full</span>}
          </p>
        ))}
      </div>
      <div inert>
        <WeekGrid compact labelled blocks={blocks} mutedSectionKeys={muted} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-40 flex-1 text-xs text-muted-foreground">
          Check eligibility and seats on ACORN. Your original plan stays unchanged.
        </p>
        <Button type="button" size="sm" onClick={addVariation}>
          <GitBranchPlus /> Add as new variation
        </Button>
      </div>
    </section>
  );
}

function meetingLabel(meeting: MeetingTime) {
  const { start, end } = meeting;
  const recurrence = meetingRecurrenceLabel(meeting, true);
  const time = `${formatDay(start.day)} ${millisofdayToHHMM(start.millisofday)}–${millisofdayToHHMM(end.millisofday)}`;
  return recurrence ? `${time} (${recurrence})` : time;
}

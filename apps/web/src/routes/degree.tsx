import { usePostHog } from "@posthog/react";
import { createFileRoute } from "@tanstack/react-router";
import type { DegreeProgram, SectionCode } from "@better-ttb/shared";
import { Plus } from "lucide-react";
import * as React from "react";

import { useSetupPending } from "@/components/first-visit";
import { AppHeader } from "@/components/app-header";
import { MobileNav } from "@/components/app-nav";
import {
  CompletedCoursesManager,
  CompletedCoursesTotal,
} from "@/components/completed-courses/manager";
import { formatCredits as formatCompletedCredits, totalCredits, useCreditWeights } from "@/components/completed-courses/utils";
import { CampusCredits, CampusJumpChip } from "@/components/degree/campus-credits";
import { BreadthJumpChip, BreadthPanel } from "@/components/degree/breadth-panel";
import { CoursePathView } from "@/components/degree/course-path-view";
import { NextCoursesPanel } from "@/components/degree/next-courses";
import {
  ProgramCard,
  programCardDomId,
  useProgramProgress,
} from "@/components/degree/program-card";
import { ProgramYearDialog } from "@/components/degree/program-year-dialog";
import { ProgramPicker } from "@/components/degree/program-picker";
import { jumpTo } from "@/components/degree/panel";
import { formatCredits, programKind } from "@/components/degree/program-meta";
import { useInProgressCourseCodes } from "@/lib/degree/in-progress";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { TooltipProvider } from "@/components/ui/tooltip";
import { calendarLabel, CURRENT_CALENDAR, isEngineeringProgram, programCatalogKey, programFaculty, programInYear, programKey, programYear } from "@/lib/degree/calendar";
import { loadProgramCatalog, useProgramCatalogs } from "@/lib/degree/use-programs";
import { useRequisiteGraph } from "@/lib/requisites/use-graph";
import { useActivePlan } from "@/lib/use-active-plan";
import { useCatalogForPlan } from "@/lib/use-catalog";
import { useCatalogStore } from "@/stores/catalog";
import { usePassedCourses } from "@/lib/use-passed-courses";
import { FACULTY_LABELS, useTermStore, type Faculty } from "@/stores/term";
import { useDegreePlanStore } from "@/stores/degree";

export interface DegreeSearch {
  /** Deep link: adds (if needed), expands and scrolls to this program id. */
  program?: string;
}

export const Route = createFileRoute("/degree")({
  validateSearch: (search: Record<string, unknown>): DegreeSearch => {
    const program =
      typeof search.program === "string" ? search.program : undefined;

    return program ? { program } : {};
  },
  head: () => ({ meta: [{ title: "Degree Planner · better-ttb" }] }),
  component: DegreeRoute,
});

function DegreeRoute() {
  const faculty = useTermStore((state) => state.faculty);
  return <DegreePlanner key={faculty} home={faculty} />;
}

function DegreePlanner({ home }: { home: Faculty }) {
  const setupPending = useSetupPending();
  const [faculty, setView] = React.useState(home);
  const posthog = usePostHog();
  const search = Route.useSearch();

  // Course names, requisite chips and the path view all need the course
  // catalog; mirror the other routes and load the active plan's sessions.
  const activePlan = useActivePlan();
  useCatalogForPlan(activePlan);

  const courseCatalog = useCatalogStore((state) => state.catalog);
  // The requisite graph is cached on the `courses` array identity, so pass the
  // catalog array straight through — never an inline `.filter()`.
  const graph = useRequisiteGraph(courseCatalog?.courses);

  const savedIds = useDegreePlanStore((state) => state.selectedPrograms);
  const selectedIds = React.useMemo(
    () => savedIds.filter((id) => programFaculty(id) === faculty),
    [savedIds, faculty],
  );
  const addProgram = useDegreePlanStore((state) => state.addProgram);

  const [pendingProgram, setPendingProgram] = React.useState<DegreeProgram | null>(null);
  const removeProgram = useDegreePlanStore((state) => state.removeProgram);
  // A plain program link should open an existing card in its saved edition.
  // Otherwise it means the newest calendar, like the picker.
  const deepLinkParam = search.program
    ? savedIds.find((id) => programKey(id) === programKey(search.program!)) ??
      (search.program.includes("@") ? search.program : programInYear(search.program, CURRENT_CALENDAR))
    : null;
  const years = selectedIds.map(programCatalogKey);
  if (deepLinkParam) years.push(programCatalogKey(deepLinkParam));
  const catalogs = useProgramCatalogs(years);
  const loading = years.some((year) => (catalogs.get(year)?.status ?? "loading") === "loading");
  const programsById = React.useMemo(() => {
    const map = new Map<string, DegreeProgram>();
    for (const { catalog } of catalogs.values()) {
      catalog?.programs.forEach((program) => map.set(program.id, program));
    }
    return map;
  }, [catalogs]);

  const selectedPrograms = React.useMemo(
    () =>
      selectedIds.flatMap((id) => {
        const program = programsById.get(id);

        return program ? [program] : [];
      }),
    [programsById, selectedIds],
  );

  const [focusProgramId, setFocusProgramId] = React.useState<string | null>(null);
  const showProgram = React.useCallback((id: string) => {
    if (!selectedIds.includes(id)) {
      posthog.capture("degree_program_added", { calendar_year: programYear(id) });
    }
    addProgram(id);
    setPendingProgram(null);
    setFocusProgramId(id);
  }, [addProgram, selectedIds, posthog]);

  const requestProgram = React.useCallback((program: DegreeProgram) => {
    // Only Arts & Science has past calendars. Programs without a code are
    // archived under their page name, so they have a year to choose too.
    if (programFaculty(program.id) === "ARTSC") setPendingProgram(program);
    else showProgram(program.id);
  }, [showProgram]);

  // New deep links follow the same calendar selection as the picker. Existing
  // programs keep their saved edition. Consume the link even if cancelled.
  const navigate = Route.useNavigate();
  const handled = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!deepLinkParam) {
      handled.current = null;
      return;
    }
    if (setupPending || loading || handled.current === deepLinkParam) return;
    const program = programsById.get(deepLinkParam);
    // A shared program may belong to the other faculty. Browse its planner
    // locally without changing the home faculty selected during setup.
    if (program && programFaculty(program.id) !== faculty) {
      setView(programFaculty(program.id));
      return;
    }
    handled.current = deepLinkParam;
    if (program) {
      if (!selectedIds.includes(program.id)) requestProgram(program);
      else setFocusProgramId(program.id);
    }
    void navigate({ search: {}, replace: true });
  }, [deepLinkParam, setupPending, loading, navigate, programsById, requestProgram, selectedIds, faculty]);

  React.useEffect(() => {
    if (!focusProgramId || !selectedIds.includes(focusProgramId) || loading) return;
    document
      .getElementById(programCardDomId(focusProgramId))
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
    setFocusProgramId(null);
  }, [focusProgramId, selectedIds, loading]);

  const [focus, setFocus] = React.useState<{ code: string; sectionCode?: SectionCode | undefined } | null>(null);

  const openCourse = React.useCallback(
    (code: string, sectionCode?: SectionCode) => {
      posthog.capture("degree_course_opened", { course_code: code });
      setFocus({ code, sectionCode });
    },
    [posthog],
  );

  const hasPrograms = selectedPrograms.length > 0;

  return (
    <TooltipProvider>
      <main className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
        <AppHeader />

        <div className="min-h-0 flex-1 overflow-y-auto pb-16 md:pb-0">
          <div className="mx-auto grid w-full max-w-6xl items-start gap-4 p-4 md:grid-cols-[minmax(0,1fr)_320px] lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="min-w-0 space-y-3">
              {faculty !== home && (
                <p className="text-sm text-muted-foreground">
                  Viewing {FACULTY_LABELS[faculty]}.{" "}
                  <button type="button" className="underline" onClick={() => setView(home)}>
                    Back to {FACULTY_LABELS[home]}
                  </button>
                </p>
              )}
              {loading && !hasPrograms && <LoadingHero />}

              {!loading && !hasPrograms && (
                <EmptyHero
                  faculty={faculty}
                  selectedIds={selectedIds}
                  onAdd={requestProgram}
                />
              )}

              {hasPrograms && (
                <>
                  <SummaryStrip
                    faculty={faculty}
                    graph={graph}
                    programs={selectedPrograms}
                    selectedIds={selectedIds}
                    onAdd={requestProgram}
                  />

                  {faculty === "ARTSC" && (
                    <NextCoursesPanel
                      programs={selectedPrograms}
                      graph={graph}
                      onOpenCourse={openCourse}
                    />
                  )}

                  {selectedPrograms.map((program, index) => (
                    <ProgramCard
                      key={programKey(program.id)}
                      program={program}
                      defaultExpanded={index === 0 || program.id === focusProgramId || program.id === deepLinkParam}
                      graph={graph}
                      onOpenCourse={openCourse}
                    />
                  ))}
                </>
              )}

              {faculty === "ARTSC" && !loading && <BreadthPanel onOpenCourse={openCourse} />}

              {(faculty === "ERIN" || faculty === "SCAR") && <CampusCredits faculty={faculty} />}

              {selectedIds.map((id) => {
                if (programsById.has(id)) return null;
                const year = programCatalogKey(id);
                const state = catalogs.get(year)?.status;
                if (!state || state === "loading") return null;
                const key = programKey(id);
                const calendar = `${faculty === "ARTSC" ? calendarLabel(programYear(id)) : FACULTY_LABELS[faculty]} calendar`;
                return (
                  <div key={id} className="flex flex-wrap gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <span>
                      {state === "error" ? `Couldn’t load the ${calendar} for ${key}.` : `${key} isn’t in the ${calendar}.`}
                    </span>
                    {state === "error" && (
                      <button type="button" className="underline" onClick={() => void loadProgramCatalog(year).catch(() => {})}>
                        Retry
                      </button>
                    )}
                    <button type="button" className="underline" aria-label={`Remove ${key}`} onClick={() => removeProgram(id)}>
                      Remove
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Ordered after the requirements on mobile, sticky beside them on
                desktop — one instance either way, so no duplicated state. */}
            <aside id={COMPLETED_ID} className="min-w-0 scroll-mt-4 md:sticky md:top-4">
              <div className="flex flex-col rounded-lg border bg-card p-3 text-card-foreground shadow-sm md:max-h-[calc(100dvh-5.5rem)]">
                <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
                  <h2 className="text-sm font-semibold">Completed courses</h2>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    <CompletedCoursesTotal />
                  </p>
                </div>
                <CompletedCoursesManager />
              </div>
            </aside>
          </div>
        </div>

        {pendingProgram && (
          <ProgramYearDialog
            key={pendingProgram.id}
            program={pendingProgram}
            onCancel={() => setPendingProgram(null)}
            onAdd={showProgram}
          />
        )}

        <PathSheet
          code={focus?.code ?? null}
          sectionCode={focus?.sectionCode}
          courses={courseCatalog?.courses ?? null}
          onOpenCourse={openCourse}
          onClose={() => setFocus(null)}
        />

        <MobileNav />
      </main>
    </TooltipProvider>
  );
}

// ---------------------------------------------------------------------------
// Onboarding
// ---------------------------------------------------------------------------

const COMPLETED_ID = "completed-courses";

function LoadingHero(): React.ReactElement {
  return (
    <div className="space-y-3 rounded-lg border bg-card p-4 shadow-sm">
      <Skeleton className="h-6 w-48" />
      <Skeleton className="h-4 w-72" />
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

function EmptyHero({
  faculty,
  selectedIds,
  onAdd,
}: {
  faculty: Faculty;
  selectedIds: readonly string[];
  onAdd: (program: DegreeProgram) => void;
}): React.ReactElement {
  return (
    <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
      <h1 className="text-base font-semibold">Plan your {FACULTY_LABELS[faculty]} degree</h1>
      <p className="mt-1 mb-3 max-w-prose text-sm text-muted-foreground">
        {faculty === "APSC"
          ? "Add your program and any majors, minors or certificates. We check required courses. Check electives and other rules in the Engineering Calendar."
          : "Add every program you’re working towards. We check requirements against your completed courses. For anything we can’t check, tick it off yourself."}
      </p>

      <ProgramPicker
        key={faculty}
        faculty={faculty}
        selectedIds={selectedIds}
        onAdd={onAdd}
        listClassName="max-h-80"
      />

      <p className="mt-3 text-xs text-muted-foreground">
        Have a transcript?{" "}
        <button
          type="button"
          className="font-medium text-foreground underline underline-offset-2"
          onClick={() => jumpTo(COMPLETED_ID, "input")}
        >
          Paste it into Completed courses
        </button>
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Summary strip
// ---------------------------------------------------------------------------

function SummaryStrip({
  faculty,
  graph,
  programs,
  selectedIds,
  onAdd,
}: {
  faculty: Faculty;
  graph: ReturnType<typeof useRequisiteGraph>;
  programs: readonly DegreeProgram[];
  selectedIds: readonly string[];
  onAdd: (program: DegreeProgram) => void;
}): React.ReactElement {
  const completed = usePassedCourses();
  const inProgress = useInProgressCourseCodes();

  const codes = React.useMemo(() => Object.keys(completed), [completed]);
  const weights = useCreditWeights();
  const credits = React.useMemo(() => totalCredits(codes, weights), [codes, weights]);
  const inProgressCredits = React.useMemo(
    () => totalCredits(inProgress.filter((code) => !(code in completed)), weights),
    [completed, inProgress, weights],
  );

  return (
    <div className="rounded-lg border bg-card p-3 text-card-foreground shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          <span className="font-semibold">
            {formatCompletedCredits(credits)} credits
          </span>
          <span className="text-muted-foreground">
            {" · "}
            {codes.length} completed {codes.length === 1 ? "course" : "courses"}
          </span>
          {inProgressCredits > 0 && (
            <span className="text-muted-foreground">
              {" · "}
              {formatCompletedCredits(inProgressCredits)} cr in progress
            </span>
          )}
        </p>

        <AddProgramPopover
          faculty={faculty}
          selectedIds={selectedIds}
          onAdd={onAdd}
        />
      </div>

      {/* Per-program totals only. Credits overlap between programs, so a
          combined "earned across all programs" figure would be a lie. */}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {programs.map((program) => (
          <ProgramJumpChip
            key={program.id}
            program={program}
            graph={graph}
            sharesName={programs.some((other) => other !== program && other.name === program.name)}
          />
        ))}
        {faculty === "ARTSC" && <BreadthJumpChip className={JUMP_CHIP_CLASSES} />}
        {(faculty === "ERIN" || faculty === "SCAR") && (
          <CampusJumpChip faculty={faculty} className={JUMP_CHIP_CLASSES} />
        )}
      </div>
    </div>
  );
}

const JUMP_CHIP_CLASSES =
  "inline-flex max-w-full items-center gap-1.5 rounded-xl border border-border px-2 py-0.5 text-left text-[11px] transition-colors hover:border-ring hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-8";

function ProgramJumpChip({
  program,
  graph,
  sharesName,
}: {
  /** UTM and UTSC publish Arts and Science versions of a program under one name. */
  sharesName: boolean;
  graph: ReturnType<typeof useRequisiteGraph>;
  program: DegreeProgram;
}): React.ReactElement {
  const progress = useProgramProgress(program, graph);

  return (
    <button
      type="button"
      onClick={() => jumpTo(programCardDomId(program.id))}
      className={JUMP_CHIP_CLASSES}
    >
      <span className="min-w-0 wrap-anywhere">
        {program.name}
        {sharesName && ` · ${programKind(program)}`}
      </span>
      <span className="shrink-0 font-medium tabular-nums text-muted-foreground">
        {isEngineeringProgram(program.id)
          ? `${progress.metClauses}/${progress.totalClauses} checked`
          : progress.percent === null
          ? `${formatCredits(progress.earnedCredits)} cr`
          : `${Math.round(progress.percent)}%`}
      </span>
    </button>
  );
}

function AddProgramPopover({
  faculty,
  selectedIds,
  onAdd,
}: {
  faculty: Faculty;
  selectedIds: readonly string[];
  onAdd: (program: DegreeProgram) => void;
}): React.ReactElement {
  const [open, setOpen] = React.useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="gap-1.5">
          <Plus className="size-3.5" />
          Add program
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(26rem,calc(100vw-2rem))] p-2"
      >
        <ProgramPicker
          faculty={faculty}
          selectedIds={selectedIds}
          onAdd={(program) => {
            setOpen(false);
            onAdd(program);
          }}
          autoFocus
          listClassName="max-h-64"
        />
      </PopoverContent>
    </Popover>
  );
}

// ---------------------------------------------------------------------------
// Course path sheet
// ---------------------------------------------------------------------------

function PathSheet({
  code,
  sectionCode,
  courses,
  onOpenCourse,
  onClose,
}: {
  code: string | null;
  sectionCode: SectionCode | undefined;
  courses: React.ComponentProps<typeof CoursePathView>["courses"] | null;
  onOpenCourse: (code: string, sectionCode?: SectionCode) => void;
  onClose: () => void;
}): React.ReactElement {
  return (
    <Sheet
      open={code !== null}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
    >
      <SheetContent side="right" className="w-full gap-0 sm:max-w-lg">
        <SheetHeader className="border-b pb-3">
          <SheetTitle>{code ?? "Course path"}</SheetTitle>
          <SheetDescription>
            Check prerequisites, corequisites and courses that list this course.
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {code === null ? null : courses === null ? (
            <div className="space-y-3 p-4">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-24 w-full" />
              <p className="text-xs text-muted-foreground">
                Loading the course catalog…
              </p>
            </div>
          ) : (
            <CoursePathView
              code={code}
              sectionCode={sectionCode}
              courses={courses}
              onOpenCourse={onOpenCourse}
              className="p-4"
            />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

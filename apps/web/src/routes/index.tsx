import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { usePostHog } from "@posthog/react";
import { detectConflicts } from "@better-ttb/generator";
import type {
  Course,
  DayNumber,
  DeliveryMode,
  MeetingTime,
  Section,
  SectionCode,
  TeachMethod,
} from "@better-ttb/shared";
import {
  ONLINE_LOCATION_LABEL,
  UNKNOWN_LOCATION_LABEL,
  isOnlineOnlySection,
  isSectionFull,
  meetingLocationLabel,
  parseSessionCode,
  sortSectionsByTime,
  sortedMeetingTimes,
} from "@better-ttb/shared";
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronsUpDown,
  Pin,
  RefreshCw,
  TriangleAlert,
  X,
} from "lucide-react";
import * as React from "react";

import { BrowseFacultyMenu, FacultyLabel } from "@/components/faculty-menu";
import { AppHeader } from "@/components/app-header";
import { EngSciCohort } from "@/components/engsci-cohort";
import { MobileNav } from "@/components/app-nav";
import { formatCredits } from "@/lib/credits";
import { sectionTitle } from "@/lib/meeting-notes";
import { createScheduleFitFilter } from "@/lib/schedule-fit";
import { useCatalogForPlan } from "@/lib/use-catalog";
import {
  DAY_FILTERS,
  DEFAULT_SEARCH_FILTERS,
  DELIVERY_MODE_LABELS,
  ENGINEERING_ELECTIVES,
  type CourseSearchFilters,
  countActiveFilters,
  createCourseSearch,
  getCourseBreadthCodes,
  getCourseDeliveryModes,
  getEngineeringElectives,
  getSearchFaculty,
  hasActiveFilters,
  hasAvailableSpace,
  searchCourses,
} from "@/lib/search";
import {
  courseAppliesToTerm,
  courseKey,
  detectLinkageViolationSectionKeys,
  pinnedKey,
  planSelectedFromTimetableSections,
  sectionConflictsWithPlan,
  selectedSectionsFromPlan,
  type PlanSelectedSection,
  type Term,
} from "@/lib/timetable";
import {
  TERM_LABELS,
  otherTerm,
  resolveCourseKey as resolveCourseKeyForTerm,
  splitResultsByTerm,
} from "@/lib/term";
import { useActivePlan, useCoursesByKey } from "@/lib/use-active-plan";
import {
  getSectionAvailability,
  isSectionWaitlisted,
  selectedOthersFor,
  type SectionAvailability,
} from "@/lib/section-status";
import { useRequisiteGraph } from "@/lib/requisites/use-graph";
import {
  CourseDetailSheet,
  formatBreadth,
  formatBreadthShort,
  formatMeetingTime,
  getTeachMethods,
} from "@/components/course/course-detail-sheet";
import { cn } from "@/lib/utils";
import { type CatalogDepartment, useCatalogStore } from "@/stores/catalog";
import {
  DEFAULT_PLAN_SESSIONS,
  type PinnedCourse,
  type Plan,
  usePlanStore,
} from "@/stores/plan";
import { isFaculty, type Faculty, useTermStore } from "@/stores/term";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TooltipProvider } from "@/components/ui/tooltip";

export interface HomeSearch {
  course?: string;
}

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): HomeSearch => {
    const course = typeof search.course === "string" ? search.course : undefined;

    return course ? { course } : {};
  },
  head: () => ({ meta: [{ title: "Search · better-ttb" }] }),
  component: Home,
});

const RESULT_ROW_HEIGHT = 64;
const RESULT_OVERSCAN = 5;

const OFFERING_LABELS: Record<SectionCode, string> = {
  F: TERM_LABELS.fall,
  S: TERM_LABELS.winter,
  Y: "Full year",
};

type ArrayFilterKey =
  | "engineeringElectives"
  | "departments"
  | "levels"
  | "sectionCodes"
  | "deliveryModes"
  | "creditWeights"
  | "breadthCodes"
  | "days";

function Home() {
  const posthog = usePostHog();
  const status = useCatalogStore((state) => state.status);
  const catalog = useCatalogStore((state) => state.catalog);
  const error = useCatalogStore((state) => state.error);
  const departments = useCatalogStore((state) => state.departments);
  const levels = useCatalogStore((state) => state.levels);
  const loadCatalog = useCatalogStore((state) => state.loadCatalog);
  const refreshCatalogCourse = useCatalogStore((state) => state.refreshCourse);
  const setPlanSessions = usePlanStore((state) => state.setPlanSessions);
  const pinCourse = usePlanStore((state) => state.pin);
  const unpinCourse = usePlanStore((state) => state.unpin);
  const choose = usePlanStore((state) => state.choose);
  const clearChoice = usePlanStore((state) => state.clearChoice);
  const activePlan = useActivePlan();
  const faculty = useTermStore((state) => state.faculty);
  const term = useTermStore((state) => state.term);
  const setTerm = useTermStore((state) => state.setTerm);
  const bothTerms = useTermStore((state) => state.searchBothTerms);
  const setBothTerms = useTermStore((state) => state.setSearchBothTerms);
  const [query, setQuery] = React.useState("");
  const debouncedQuery = useDebouncedValue(query, 100);
  const [requestedFilters, setFilters] = React.useState<CourseSearchFilters>({
    ...DEFAULT_SEARCH_FILTERS,
    faculty,
  });
  const [previousFaculty, setPreviousFaculty] = React.useState(faculty);
  const scope = getSearchFaculty(debouncedQuery, requestedFilters);
  if (faculty !== previousFaculty) {
    // Clear hidden requirements before rendering results for the new faculty.
    setPreviousFaculty(faculty);
    setFilters({
      ...requestedFilters,
      faculty,
      breadthCodes: [],
      engineeringElectives: [],
    });
  } else if (scope === "all" && requestedFilters.faculty !== faculty) {
    // Clearing a cross-faculty search should return to the home catalog.
    setFilters({ ...requestedFilters, faculty });
  }

  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const searchCourseParam = search.course;
  const [activeIndex, setActiveIndex] = React.useState(0);
  const [mobileTab, setMobileTab] = React.useState<"search" | "pinned">("search");
  const [refreshingCourseKey, setRefreshingCourseKey] = React.useState<
    string | null
  >(null);
  const [refreshError, setRefreshError] = React.useState<{
    courseKey: string;
    message: string;
  } | null>(null);
  useCatalogForPlan(activePlan);

  const searchIndex = React.useMemo(
    () => (catalog ? createCourseSearch(catalog.courses) : null),
    [catalog],
  );
  const coursesByKey = useCoursesByKey();
  const graph = useRequisiteGraph(catalog?.courses);
  const resolveCourseKey = React.useCallback(
    (value: string): string | null =>
      resolveCourseKeyForTerm(value, coursesByKey, term),
    [coursesByKey, term],
  );
  const planSelectedSections = React.useMemo(
    () =>
      planSelectedFromTimetableSections(
        selectedSectionsFromPlan(activePlan, coursesByKey),
      ),
    [activePlan, coursesByKey],
  );

  const canCheckSchedule = planSelectedSections.length > 0;
  const filters = React.useMemo(
    () =>
      requestedFilters.fitsSchedule && !canCheckSchedule
        ? { ...requestedFilters, fitsSchedule: false }
        : requestedFilters,
    [requestedFilters, canCheckSchedule],
  );
  const scheduleFit = React.useMemo(
    () =>
      filters.fitsSchedule
        ? createScheduleFitFilter(planSelectedSections)
        : undefined,
    [filters.fitsSchedule, planSelectedSections],
  );
  const matches = React.useMemo(
    () =>
      searchIndex
        ? searchCourses(searchIndex, debouncedQuery, filters, scheduleFit)
        : ([] satisfies Course[]),
    [debouncedQuery, filters, scheduleFit, searchIndex],
  );
  const { inTerm, otherTermOnly } = React.useMemo(
    () => splitResultsByTerm(matches, coursesByKey, term),
    [coursesByKey, matches, term],
  );
  const results = bothTerms ? matches : inTerm;
  const narrowed = debouncedQuery.trim().length > 0 || hasActiveFilters(filters);
  const otherTermLink = !bothTerms && otherTermOnly > 0 && (narrowed || !results.length) ? (
    <button
      type="button"
      className="shrink-0 rounded-sm text-xs font-medium whitespace-nowrap text-muted-foreground underline underline-offset-4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring sm:text-sm"
      onClick={() => setTerm(otherTerm(term))}
    >
      {otherTermOnly.toLocaleString()} only in {TERM_LABELS[otherTerm(term)].toLowerCase()}
    </button>
  ) : null;

  React.useEffect(() => {
    setActiveIndex(0);
  }, [bothTerms, debouncedQuery, filters, scheduleFit, term]);
  const breadthOptions = React.useMemo(() => {
    const breadths = new Set<string>();

    catalog?.courses.forEach((course) => {
      getCourseBreadthCodes(course, faculty).forEach((breadth) => breadths.add(breadth));
    });

    return [...breadths].sort(compareBreadthCodes);
  }, [catalog, faculty]);
  const creditOptions = React.useMemo(() => {
    const credits = new Set<number>();

    catalog?.courses.forEach((course) => credits.add(course.maxCredit));
    return [...credits].sort((left, right) => left - right);
  }, [catalog]);
  // Resolve the URL once the catalog arrives. An empty catalog on first
  // render must not clear a shared link before we can look up the course.
  const selectedCourseKey = searchCourseParam ? resolveCourseKey(searchCourseParam) : null;
  const selectedCourse = selectedCourseKey
    ? coursesByKey.get(selectedCourseKey) ?? null
    : null;
  const setSelectedCourseKey = React.useCallback(
    (key: string | null) => {
      void navigate({ search: key ? { course: key } : {}, replace: true });
    },
    [navigate],
  );

  // Expand bare course codes so sharing the link preserves the term.
  React.useEffect(() => {
    if (selectedCourseKey && selectedCourseKey !== searchCourseParam) {
      setSelectedCourseKey(selectedCourseKey);
    }
  }, [selectedCourseKey, searchCourseParam, setSelectedCourseKey]);

  async function refreshCourseData(course: Course) {
    const key = courseKey(course);

    setRefreshingCourseKey(key);
    setRefreshError(null);

    try {
      await refreshCatalogCourse(course);
    } catch (refreshErrorValue) {
      setRefreshError({
        courseKey: key,
        message:
          refreshErrorValue instanceof Error
            ? refreshErrorValue.message
            : String(refreshErrorValue),
      });
    } finally {
      setRefreshingCourseKey((current) => (current === key ? null : current));
    }
  }

  function clearFilters() {
    setFilters({ ...DEFAULT_SEARCH_FILTERS, faculty: filters.faculty });
  }

  function toggleArrayFilter(key: ArrayFilterKey, value: string | number) {
    setFilters((current) => {
      switch (key) {
        case "engineeringElectives":
          return {
            ...current,
            engineeringElectives: toggleValue(
              current.engineeringElectives,
              String(value),
            ),
          };
        case "departments":
          return {
            ...current,
            departments: toggleValue(current.departments, String(value)),
          };
        case "levels":
          return {
            ...current,
            levels: toggleValue(current.levels, String(value)),
          };
        case "sectionCodes":
          return {
            ...current,
            sectionCodes: toggleValue(
              current.sectionCodes,
              String(value) as SectionCode,
            ),
          };
        case "deliveryModes":
          return {
            ...current,
            deliveryModes: toggleValue(
              current.deliveryModes,
              String(value) as DeliveryMode,
            ),
          };
        case "creditWeights":
          return {
            ...current,
            creditWeights: toggleValue(current.creditWeights, Number(value)),
          };
        case "breadthCodes":
          return {
            ...current,
            breadthCodes: toggleValue(current.breadthCodes, String(value)),
          };
        case "days":
          return {
            ...current,
            days: toggleValue(current.days, Number(value) as DayNumber),
          };
      }
    });
  }

  // Wait for typing to settle, but count fast selections before opening the sheet.
  const lastSearch = React.useRef("");
  const trackSearch = React.useCallback(() => {
    if (status !== "ready" || !searchIndex || query !== debouncedQuery) return;
    const text = debouncedQuery.trim();
    const key = JSON.stringify([text, filters, term, bothTerms]);
    if (!narrowed) {
      lastSearch.current = "";
    } else if (key !== lastSearch.current) {
      lastSearch.current = key;
      posthog.capture("course_searched", {
        query_length: text.length,
        filter_count: countActiveFilters(filters),
        result_count: results.length,
        both_terms: bothTerms,
        term,
      });
    }
  }, [status, searchIndex, query, debouncedQuery, filters, term, bothTerms, narrowed, results.length, posthog]);

  React.useEffect(() => {
    const timer = setTimeout(trackSearch, 400);
    return () => clearTimeout(timer);
  }, [trackSearch]);

  function openResult(course: Course, index: number) {
    trackSearch();
    posthog.capture("search_result_opened", {
      course_code: course.code,
      section_code: course.sectionCode,
      position: index + 1,
      result_count: results.length,
      narrowed,
    });
    setSelectedCourseKey(courseKey(course));
  }

  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (results.length === 0) {
      return;
    }

    if (event.key === "ArrowDown") {
      // stop cmdk's root handler from also acting on arrow keys.
      event.preventDefault();
      event.stopPropagation();
      setActiveIndex((current) => Math.min(current + 1, results.length - 1));
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      setActiveIndex((current) => Math.max(current - 1, 0));
      return;
    }

    const activeCourse = results[activeIndex];

    if (event.key === "Enter" && activeCourse) {
      event.preventDefault();
      event.stopPropagation();
      openResult(activeCourse, activeIndex);
      return;
    }
  }

  return (
    <TooltipProvider>
      <main className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
        <AppHeader />
        <h1 className="sr-only">Build your plan</h1>

        <div className="border-b p-1 lg:hidden">
          <Tabs
            value={mobileTab}
            onValueChange={(value) => setMobileTab(value as "search" | "pinned")}
          >
            <TabsList className="w-full">
              <TabsTrigger value="search" className="flex-1">
                Search
              </TabsTrigger>
              <TabsTrigger value="pinned" className="flex-1">
                Pinned
                <span className="font-normal tabular-nums text-muted-foreground">
                  {
                    activePlan.pinned.filter((pinned) =>
                      courseAppliesToTerm(pinned.sectionCode, term),
                    ).length
                  }
                </span>
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        {status === "empty" ? (
          <CatalogEmptyState
            // Plans saved with a session set we no longer publish have no
            // catalog to load; this is their way back.
            onUseDefaultSessions={
              activePlan.sessions.join(",") === DEFAULT_PLAN_SESSIONS.join(",")
                ? null
                : () => setPlanSessions(DEFAULT_PLAN_SESSIONS)
            }
          />
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-1 pb-16 md:pb-0 lg:grid-cols-[minmax(440px,1fr)_420px] xl:grid-cols-[minmax(560px,1fr)_460px]">
            <section
              className={cn(
                "min-h-0 grid-rows-[auto_minmax(0,1fr)] lg:grid lg:border-r",
                mobileTab === "search" ? "grid" : "hidden lg:grid",
              )}
            >
              <SearchPanel
                query={query}
                filters={filters}
                canCheckSchedule={canCheckSchedule}
                faculty={faculty}
                scope={scope}
                onBrowseFaculty={(next) =>
                  setFilters((current) => ({ ...current, faculty: next }))
                }
                bothTerms={bothTerms}
                onBothTermsChange={setBothTerms}
                otherTermLink={results.length ? otherTermLink : null}
                departments={departments}
                levels={levels}
                breadthOptions={breadthOptions}
                creditOptions={creditOptions}
                onQueryChange={setQuery}
                onSearchKeyDown={handleSearchKeyDown}
                onClearFilters={clearFilters}
                onToggleArrayFilter={toggleArrayFilter}
                onInstructorChange={(instructor) =>
                  setFilters((current) => ({ ...current, instructor }))
                }
                onBooleanFilterChange={(key, value) =>
                  setFilters((current) => ({ ...current, [key]: value }))
                }
              />
              <CourseResults
                status={status}
                error={error}
                term={term}
                results={results}
                faculty={faculty}
                scope={scope}
                bothTerms={bothTerms}
                otherTermLink={otherTermLink}
                onClearFilters={hasActiveFilters(filters) ? clearFilters : null}
                activePlan={activePlan}
                activeIndex={activeIndex}
                onRetry={() => void loadCatalog(activePlan.sessions)}
                onOpenCourse={openResult}
                onPinCourse={(course) => {
                  pinCourse(course.code, course.sectionCode);
                  posthog.capture("course_pinned", {
                    course_code: course.code,
                    section_code: course.sectionCode,
                  });
                }}
                onUnpinCourse={(course) => {
                  unpinCourse(course.code, course.sectionCode);
                  posthog.capture("course_unpinned", {
                    course_code: course.code,
                    section_code: course.sectionCode,
                  });
                }}
              />
            </section>

            <PlanPanel
              plan={activePlan}
              term={term}
              coursesByKey={coursesByKey}
              planSelectedSections={planSelectedSections}
              className={cn(mobileTab === "pinned" ? "flex" : "hidden lg:flex")}
              onChoose={choose}
              onClearChoice={clearChoice}
              onUnpin={unpinCourse}
              onShowOtherTerm={() => setTerm(otherTerm(term))}
              onOpenCourse={(pinned) =>
                setSelectedCourseKey(pinnedKey(pinned))
              }
            />
          </div>
        )}

        <CourseDetailSheet
          course={selectedCourse}
          activePlan={activePlan}
          planSelectedSections={planSelectedSections}
          refreshError={
            selectedCourseKey === refreshError?.courseKey
              ? refreshError.message
              : null
          }
          refreshing={selectedCourseKey === refreshingCourseKey}
          pinned={
            selectedCourse
              ? isCoursePinned(activePlan, selectedCourse.code, selectedCourse.sectionCode)
              : false
          }
          onChoose={choose}
          onClearChoice={clearChoice}
          onOpenChange={(open) => {
            if (!open) {
              setSelectedCourseKey(null);
              setRefreshError(null);
              document
                .querySelector<HTMLInputElement>("[data-course-search]")
                ?.focus();
            }
          }}
          onPin={(course) => pinCourse(course.code, course.sectionCode)}
          onUnpin={(course) => unpinCourse(course.code, course.sectionCode)}
          onRefresh={refreshCourseData}
          onOpenCourse={(code) => {
            const key = resolveCourseKey(code);

            if (key) {
              setSelectedCourseKey(key);
              posthog.capture("requisite_course_opened", {
                course_code: code,
              });
            }
          }}
          graph={graph}
        />

        <MobileNav />
      </main>
    </TooltipProvider>
  );
}

interface BrowseControls {
  scope: CourseSearchFilters["faculty"];
  onBrowseFaculty: (faculty: Faculty) => void;
  bothTerms: boolean;
  onBothTermsChange: (bothTerms: boolean) => void;
}

function SearchPanel({
  query,
  filters,
  canCheckSchedule,
  faculty,
  scope,
  onBrowseFaculty,
  bothTerms,
  onBothTermsChange,
  otherTermLink,
  departments,
  levels,
  breadthOptions,
  creditOptions,
  onQueryChange,
  onSearchKeyDown,
  onClearFilters,
  onToggleArrayFilter,
  onInstructorChange,
  onBooleanFilterChange,
}: BrowseControls & {
  query: string;
  filters: CourseSearchFilters;
  canCheckSchedule: boolean;
  faculty: Faculty;
  otherTermLink: React.ReactNode;
  departments: CatalogDepartment[];
  levels: string[];
  breadthOptions: string[];
  creditOptions: number[];
  onQueryChange: (query: string) => void;
  onSearchKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  onClearFilters: () => void;
  onToggleArrayFilter: (key: ArrayFilterKey, value: string | number) => void;
  onInstructorChange: (value: string) => void;
  onBooleanFilterChange: (
    key: "availableSpace" | "waitlistable" | "fitsSchedule",
    value: boolean,
  ) => void;
}) {
  const activeFilterCount = countActiveFilters(filters);

  return (
    <div className="@container space-y-2 border-b px-4 pt-4 pb-2">
      <div className="flex h-10 items-center rounded-md border bg-popover">
        <Command
          label="Search courses"
          className="min-w-0 flex-1 [&_[data-slot=command-input-wrapper]]:h-full [&_[data-slot=command-input-wrapper]]:border-b-0"
        >
          <CommandInput
            autoFocus
            data-course-search
            value={query}
            onValueChange={onQueryChange}
            onKeyDown={onSearchKeyDown}
            placeholder={otherTermLink ? "Search courses" : "Search by code, title or description"}
            className="h-10 min-w-0"
          />
        </Command>
        {otherTermLink && <div className="pe-3">{otherTermLink}</div>}
      </div>

      <FilterBar
        scope={scope}
        onBrowseFaculty={onBrowseFaculty}
        bothTerms={bothTerms}
        onBothTermsChange={onBothTermsChange}
        count={activeFilterCount}
        onClear={onClearFilters}
      >
        <FilterChip label="Department" count={filters.departments.length}>
          <DepartmentOptions
            departments={departments}
            selected={filters.departments}
            onToggle={(department) => onToggleArrayFilter("departments", department)}
          />
        </FilterChip>

        <FilterChip label="Level" count={filters.levels.length}>
          <div className="grid grid-cols-2 gap-2">
            {levels.map((level) => (
              <CheckRow
                key={level}
                label={faculty === "SCAR" && ["100", "200", "300", "400"].includes(level) ? `${String.fromCharCode(64 + Number(level) / 100)}-level (${level})` : `${level}-level`}
                checked={filters.levels.includes(level)}
                onCheckedChange={() => onToggleArrayFilter("levels", level)}
              />
            ))}
          </div>
        </FilterChip>

        <FilterChip
          label="Offering"
          count={
            filters.sectionCodes.length +
            filters.deliveryModes.length +
            filters.creditWeights.length
          }
        >
          <CheckRow
            label="Full-year courses only"
            checked={filters.sectionCodes.includes("Y")}
            onCheckedChange={() => onToggleArrayFilter("sectionCodes", "Y")}
          />
          <FilterGroup title="Delivery">
            {(Object.keys(DELIVERY_MODE_LABELS) as DeliveryMode[]).map((mode) => (
              <CheckRow
                key={mode}
                label={DELIVERY_MODE_LABELS[mode]}
                checked={filters.deliveryModes.includes(mode)}
                onCheckedChange={() => onToggleArrayFilter("deliveryModes", mode)}
              />
            ))}
          </FilterGroup>
          <FilterGroup title="Credit">
            {creditOptions.map((credit) => (
              <CheckRow
                key={credit}
                label={`${formatCredits(credit)} credit`}
                checked={filters.creditWeights.includes(credit)}
                onCheckedChange={() => onToggleArrayFilter("creditWeights", credit)}
              />
            ))}
          </FilterGroup>
        </FilterChip>

        {faculty !== "APSC" ? (
          <FilterChip label={faculty === "ERIN" ? "Distribution" : "Breadth"} count={filters.breadthCodes.length}>
            <div className="space-y-1">
              {breadthOptions.map((breadth) => (
                <CheckRow
                  key={breadth}
                  label={formatBreadth(breadth)}
                  checked={filters.breadthCodes.includes(breadth)}
                  onCheckedChange={() => onToggleArrayFilter("breadthCodes", breadth)}
                />
              ))}
            </div>
          </FilterChip>
        ) : (
          <FilterChip label="Electives" count={filters.engineeringElectives.length}>
            <FilterGroup title="Engineering electives">
              {Object.entries(ENGINEERING_ELECTIVES).map(([code, label]) => (
                <CheckRow
                  key={code}
                  label={label}
                  detail={code}
                  checked={filters.engineeringElectives.includes(code)}
                  onCheckedChange={() =>
                    onToggleArrayFilter("engineeringElectives", code)
                  }
                />
              ))}
            </FilterGroup>
            <p className="text-xs text-muted-foreground">
              Includes courses from every campus.
            </p>
          </FilterChip>
        )}

        <FilterChip
          label="Schedule"
          count={
            filters.days.length +
            Number(filters.fitsSchedule) +
            (filters.availableSpace ? 1 : 0) +
            (filters.waitlistable ? 1 : 0) +
            (filters.instructor.trim() ? 1 : 0)
          }
        >
          <div className="space-y-1 pb-2">
            <SwitchRow
              label="Fits my schedule"
              disabled={!canCheckSchedule}
              describedBy="schedule-fit-hint"
              checked={filters.fitsSchedule}
              onCheckedChange={(checked) =>
                onBooleanFilterChange("fitsSchedule", checked)
              }
            />
            <p id="schedule-fit-hint" className="text-xs text-muted-foreground">
              {canCheckSchedule
                ? "Checks for time conflicts with sections you chose manually."
                : "Select a section manually to check for time conflicts."}
            </p>
          </div>
          <FilterGroup title="Days with meetings">
            <div className="grid grid-cols-2 gap-2">
              {DAY_FILTERS.map((day) => (
                <CheckRow
                  key={day.value}
                  label={day.label}
                  checked={filters.days.includes(day.value)}
                  onCheckedChange={() => onToggleArrayFilter("days", day.value)}
                />
              ))}
            </div>
          </FilterGroup>
          <FilterGroup title="Instructor">
            <Input
              value={filters.instructor}
              onChange={(event) => onInstructorChange(event.target.value)}
              placeholder="Name contains"
            />
          </FilterGroup>
          <div className="space-y-3 pt-2">
            <SwitchRow
              label="Available space"
              checked={filters.availableSpace}
              onCheckedChange={(checked) =>
                onBooleanFilterChange("availableSpace", checked)
              }
            />
            <SwitchRow
              label="Waitlistable"
              checked={filters.waitlistable}
              onCheckedChange={(checked) =>
                onBooleanFilterChange("waitlistable", checked)
              }
            />
          </div>
        </FilterChip>
      </FilterBar>
    </div>
  );
}

// The plan sidebar can make the search pane narrow even on a desktop.
const CompactFilters = React.createContext(false);

function FilterBar({
  scope,
  onBrowseFaculty,
  bothTerms,
  onBothTermsChange,
  count,
  onClear,
  children,
}: BrowseControls & {
  count: number;
  onClear: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="-ms-2 flex items-center text-sm font-medium whitespace-nowrap text-muted-foreground">
      {scope === "all" ? (
        <span className="min-w-0 truncate px-2">All campuses</span>
      ) : (
        <BrowseFacultyMenu value={scope} onChange={onBrowseFaculty} />
      )}
      <div className="hidden items-center @min-[46rem]:flex">
        {children}
        {count > 0 && (
          <Button variant="ghost" size="icon-sm" onClick={onClear} aria-label="Clear filters" title="Clear filters">
            <X />
          </Button>
        )}
      </div>
      <div className="@min-[46rem]:hidden">
        <FilterChip label="Filters" count={count}>
          <CompactFilters.Provider value={true}>
            {children}
          </CompactFilters.Provider>
          {count > 0 && (
            <Button className="mt-2 w-full" variant="outline" size="sm" onClick={onClear}>
              Clear filters
            </Button>
          )}
        </FilterChip>
      </div>
      <label className="ms-auto flex min-h-8 cursor-pointer items-center gap-2 ps-2 text-xs font-normal hover:text-foreground @sm:text-sm">
        Both terms
        <Switch checked={bothTerms} onCheckedChange={onBothTermsChange} />
      </label>
    </div>
  );
}

function DepartmentOptions({
  departments,
  selected,
  onToggle,
}: {
  departments: CatalogDepartment[];
  selected: string[];
  onToggle: (value: string) => void;
}) {
  const [query, setQuery] = React.useState("");
  const needle = query.trim().toLowerCase();
  const matches = departments.filter(({ label }) =>
    label.toLowerCase().includes(needle),
  );

  return (
    <div className="space-y-2">
      <Input
        type="search"
        aria-label="Search departments"
        placeholder="Department code or name"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="max-h-80 space-y-1 overflow-y-auto overscroll-contain">
        {matches.map((department) => (
          <CheckRow
            key={department.value}
            label={department.label}
            detail={String(department.count)}
            checked={selected.includes(department.value)}
            onCheckedChange={() => onToggle(department.value)}
          />
        ))}
        {matches.length === 0 && (
          <p className="py-2 text-sm text-muted-foreground">No departments match.</p>
        )}
      </div>
    </div>
  );
}

function FilterChip({
  label,
  count,
  children,
}: {
  label: string;
  count: number;
  children: React.ReactNode;
}) {
  if (React.useContext(CompactFilters)) {
    return (
      <details className="group border-b last:border-b-0">
        <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1 text-sm font-medium [&::-webkit-details-marker]:hidden">
          {label}{count > 0 && ` (${count})`}
          <ChevronDown className="ms-auto size-4 opacity-60 group-open:rotate-180" />
        </summary>
        <div className="pb-3">{children}</div>
      </details>
    );
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn(
            "gap-1 px-1 has-[>svg]:px-1 @min-[50rem]:px-2 @min-[50rem]:has-[>svg]:px-2",
            count > 0 ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {label}
          {count > 0 ? (
            <span className="min-w-4 rounded-full bg-muted px-1 text-xs tabular-nums">{count}</span>
          ) : (
            <ChevronDown className="size-3.5 opacity-60" />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={8}
        className="max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain p-3"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

function FilterGroup({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2 py-2 first:pt-0 last:pb-0">
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      <div className="space-y-1">{children}</div>
    </div>
  );
}

function CheckRow({
  label,
  detail,
  checked,
  onCheckedChange,
}: {
  label: string;
  detail?: string;
  checked: boolean;
  onCheckedChange: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      className="flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
      onClick={onCheckedChange}
    >
      <Check
        className={cn("size-3.5 shrink-0", !checked && "opacity-0")}
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1 py-1 wrap-anywhere">{label}</span>
      {detail && <span className="shrink-0 text-xs text-muted-foreground">{detail}</span>}
    </button>
  );
}

function SwitchRow({
  label,
  checked,
  disabled,
  describedBy,
  onCheckedChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  describedBy?: string;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <label
      className={cn(
        "flex items-center justify-between gap-3 text-sm",
        disabled ? "text-muted-foreground" : "cursor-pointer",
      )}
    >
      <span>{label}</span>
      <Switch
        checked={checked}
        disabled={disabled}
        aria-describedby={describedBy}
        onCheckedChange={onCheckedChange}
      />
    </label>
  );
}

function CourseResults({
  status,
  error,
  term,
  results,
  faculty,
  scope,
  bothTerms,
  otherTermLink,
  onClearFilters,
  activePlan,
  activeIndex,
  onRetry,
  onOpenCourse,
  onPinCourse,
  onUnpinCourse,
}: {
  status: string;
  error: string | null;
  term: Term;
  results: Course[];
  faculty: Faculty;
  scope: CourseSearchFilters["faculty"];
  bothTerms: boolean;
  otherTermLink: React.ReactNode;
  /** Null when no filters are on. */
  onClearFilters: (() => void) | null;
  activePlan: Plan;
  activeIndex: number;
  onRetry: () => void;
  onOpenCourse: (course: Course, index: number) => void;
  onPinCourse: (course: Course) => void;
  onUnpinCourse: (course: Course) => void;
}) {
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = React.useState(0);
  const startIndex = Math.max(
    0,
    Math.floor(scrollTop / RESULT_ROW_HEIGHT) - RESULT_OVERSCAN,
  );
  // Enough rows to fill a tall monitor.
  const visibleCount = 28 + RESULT_OVERSCAN * 2;
  const visibleCourses = results.slice(startIndex, startIndex + visibleCount);

  React.useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
    setScrollTop(0);
  }, [bothTerms, faculty, scope, term]);

  // Keep the keyboard-highlighted row within the scroll viewport.
  React.useEffect(() => {
    const container = scrollRef.current;

    if (!container || results.length === 0) {
      return;
    }

    const rowTop = activeIndex * RESULT_ROW_HEIGHT;
    const rowBottom = rowTop + RESULT_ROW_HEIGHT;

    if (rowTop < container.scrollTop) {
      container.scrollTop = rowTop;
    } else if (rowBottom > container.scrollTop + container.clientHeight) {
      container.scrollTop = rowBottom - container.clientHeight;
    }
  }, [activeIndex, results.length]);

  const termName = TERM_LABELS[term].toLowerCase();

  if (status === "loading" || status === "idle") {
    return <CourseResultsSkeleton />;
  }

  if (status === "error") {
    return (
      <div className="p-4">
        <InlineError
          message={error ?? "Catalog could not be loaded."}
          onRetry={onRetry}
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-col">
      <span className="sr-only" role="status">
        {results.length.toLocaleString()} {bothTerms ? "" : termName} {results.length === 1 ? "course" : "courses"}
      </span>
      {results.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1 p-8 text-center text-sm text-muted-foreground">
          <p>No {bothTerms ? "" : `${termName} `}courses match.</p>
          {otherTermLink}
          {onClearFilters && (
            <Button type="button" variant="outline" size="sm" className="mt-2" onClick={onClearFilters}>
              Clear filters
            </Button>
          )}
        </div>
      ) : (
        <div
          ref={scrollRef}
          className="min-h-0 flex-1 overflow-y-auto"
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        >
          <div
            className="relative"
            style={{ height: results.length * RESULT_ROW_HEIGHT }}
          >
            <div
              className="absolute inset-x-0 top-0"
              style={{ transform: `translateY(${startIndex * RESULT_ROW_HEIGHT}px)` }}
            >
              {visibleCourses.map((course, offset) => {
                const pinned = isCoursePinned(
                  activePlan,
                  course.code,
                  course.sectionCode,
                );

                return (
                  <CourseResultRow
                    key={courseKey(course)}
                    course={course}
                    faculty={faculty}
                    pinned={pinned}
                    showTerm={bothTerms}
                    active={startIndex + offset === activeIndex}
                    onOpen={() => onOpenCourse(course, startIndex + offset)}
                    onPin={() => onPinCourse(course)}
                    onUnpin={() => onUnpinCourse(course)}
                  />
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function CourseResultRow({
  course,
  faculty,
  pinned,
  showTerm,
  active,
  onOpen,
  onPin,
  onUnpin,
}: {
  course: Course;
  faculty: Faculty;
  pinned: boolean;
  /** Names the row's term, for lists where a code can appear once per term. */
  showTerm: boolean;
  active: boolean;
  onOpen: () => void;
  onPin: () => void;
  onUnpin: () => void;
}) {
  const breadths = faculty !== "APSC" ? getCourseBreadthCodes(course, faculty) : [];
  const electives = faculty === "APSC" ? getEngineeringElectives(course) : [];
  const full = course.primaryFull || !hasAvailableSpace(course);
  const waitlistedCount = course.sections.filter(isSectionWaitlisted).length;
  const offering = OFFERING_LABELS[course.sectionCode];

  return (
    <div
      style={{ height: RESULT_ROW_HEIGHT }}
      className={cn(
        "flex items-center border-b pr-3 transition-colors hover:bg-accent/50",
        active && "bg-accent/60",
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-current={active}
        className="flex h-full min-w-0 flex-1 flex-col justify-center gap-1 pl-4 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
      >
        <span className="flex max-w-full items-center gap-2 text-sm">
          <span className="shrink-0 font-semibold">{course.code}</span>
          <span className="truncate">{course.name}</span>
          {course.faculty.code !== faculty && (
            <Badge variant="secondary" className="rounded-md px-1.5 py-0">
              {isFaculty(course.faculty.code) ? (
                <FacultyLabel faculty={course.faculty.code} />
              ) : (
                course.faculty.name
              )}
            </Badge>
          )}
        </span>
        <span className="flex max-w-full items-center gap-1.5 truncate text-xs text-muted-foreground">
          {showTerm && (
            <span className="font-medium text-foreground">{offering}</span>
          )}
          <span>
            {showTerm && "· "}
            {formatCredits(course.maxCredit)} credit
          </span>
          {!showTerm && course.sectionCode === "Y" && <span>· {offering}</span>}
          {electives.map((code) => (
            <Badge
              key={code}
              variant="outline"
              className="rounded-md px-1.5 py-0"
              title={ENGINEERING_ELECTIVES[code]}
            >
              {code}
            </Badge>
          ))}
          {breadths.length > 0 && (
            <span title={breadths.map(formatBreadth).join(", ")}>
              · {breadths.map(formatBreadthShort).join(", ")}
            </span>
          )}
          {full && <span className="font-medium text-destructive">· Full</span>}
          {waitlistedCount > 0 && (
            <span className="text-amber-700 dark:text-amber-400">
              · {waitlistedCount} of {course.sections.length} sections waitlisted
            </span>
          )}
        </span>
      </button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-pressed={pinned}
        aria-label={`${pinned ? "Unpin" : "Pin"} ${course.code}${showTerm ? `, ${offering}` : ""}`}
        className={cn(!pinned && "text-muted-foreground")}
        onClick={pinned ? onUnpin : onPin}
      >
        <Pin className={cn(pinned && "fill-current")} />
        <span className="hidden sm:inline">{pinned ? "Pinned" : "Pin"}</span>
      </Button>
    </div>
  );
}

function PlanPanel({
  plan,
  term,
  coursesByKey,
  planSelectedSections,
  className,
  onChoose,
  onClearChoice,
  onUnpin,
  onOpenCourse,
  onShowOtherTerm,
}: {
  plan: Plan;
  term: Term;
  coursesByKey: Map<string, Course>;
  planSelectedSections: readonly PlanSelectedSection[];
  className?: string;
  onChoose: (
    courseCode: string,
    sectionCode: SectionCode,
    teachMethod: TeachMethod,
    sectionName: string,
  ) => void;
  onClearChoice: (
    courseCode: string,
    sectionCode: SectionCode,
    teachMethod: TeachMethod,
  ) => void;
  onUnpin: (courseCode: string, sectionCode: SectionCode) => void;
  onOpenCourse: (pinned: PinnedCourse) => void;
  onShowOtherTerm: () => void;
}) {
  const conflictKeys = React.useMemo(
    () => detectPlanConflictKeys(plan, coursesByKey),
    [coursesByKey, plan],
  );
  const linkageViolationKeys = React.useMemo(
    () => detectLinkageViolationSectionKeys(planSelectedSections),
    [planSelectedSections],
  );
  const other = otherTerm(term);
  // Half-courses first; full-year ones run in both terms, so they sit in their
  // own group at the end of either.
  const halfCourses = plan.pinned.filter(
    (pinned) =>
      pinned.sectionCode !== "Y" && courseAppliesToTerm(pinned.sectionCode, term),
  );
  const yearCourses = plan.pinned.filter((pinned) => pinned.sectionCode === "Y");
  const otherCourses = plan.pinned.filter(
    (pinned) => !courseAppliesToTerm(pinned.sectionCode, term),
  );
  const otherHasConflict = otherCourses.some((pinned) =>
    [...conflictKeys].some((key) => key.startsWith(`${pinnedKey(pinned)}:`)),
  );
  const termName = TERM_LABELS[term].toLowerCase();

  function renderCourses(courses: readonly PinnedCourse[]) {
    return (
      <ul className="divide-y">
        {courses.map((pinned) => (
          <PinnedCourseItem
            key={pinnedKey(pinned)}
            pinned={pinned}
            course={coursesByKey.get(pinnedKey(pinned)) ?? null}
            catalogLoaded={coursesByKey.size > 0}
            conflictKeys={conflictKeys}
            linkageViolationKeys={linkageViolationKeys}
            planSelectedSections={planSelectedSections}
            onChoose={onChoose}
            onClearChoice={onClearChoice}
            onUnpin={onUnpin}
            onOpenCourse={onOpenCourse}
          />
        ))}
      </ul>
    );
  }

  return (
    <aside className={cn("min-h-0 flex-col", className)}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <EngSciCohort />
        {halfCourses.length > 0 && (
          <>
            <h2 className="px-4 pt-5 text-sm font-semibold">{TERM_LABELS[term]} courses</h2>
            {renderCourses(halfCourses)}
          </>
        )}
        {halfCourses.length === 0 && yearCourses.length === 0 && (
          <p className="px-4 py-5 text-sm text-muted-foreground">
            Nothing pinned yet. Pin {termName} courses from the search results to
            choose their sections here.
          </p>
        )}
        {yearCourses.length > 0 && (
          <>
            <h2
              className={cn(
                "px-4 pt-5 text-sm font-semibold",
                halfCourses.length > 0 && "border-t",
              )}
            >
              Full-year courses
            </h2>
            {renderCourses(yearCourses)}
          </>
        )}
      </div>

      {otherCourses.length > 0 && (
        <button
          type="button"
          className="flex min-h-11 shrink-0 items-center gap-2 border-t px-4 text-left text-sm text-muted-foreground outline-none transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
          onClick={onShowOtherTerm}
        >
          <span className="flex-1">
            {otherCourses.length} {TERM_LABELS[other].toLowerCase()}{" "}
            {otherCourses.length === 1 ? "course" : "courses"}
            {otherHasConflict && (
              <span className="text-destructive"> · has a conflict</span>
            )}
          </span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </button>
      )}
    </aside>
  );
}

function PinnedCourseItem({
  pinned,
  course,
  catalogLoaded,
  conflictKeys,
  linkageViolationKeys,
  planSelectedSections,
  onChoose,
  onClearChoice,
  onUnpin,
  onOpenCourse,
}: {
  pinned: PinnedCourse;
  course: Course | null;
  catalogLoaded: boolean;
  conflictKeys: Set<string>;
  linkageViolationKeys: Set<string>;
  planSelectedSections: readonly PlanSelectedSection[];
  onChoose: (
    courseCode: string,
    sectionCode: SectionCode,
    teachMethod: TeachMethod,
    sectionName: string,
  ) => void;
  onClearChoice: (
    courseCode: string,
    sectionCode: SectionCode,
    teachMethod: TeachMethod,
  ) => void;
  onUnpin: (courseCode: string, sectionCode: SectionCode) => void;
  onOpenCourse: (pinned: PinnedCourse) => void;
}) {
  const teachMethods = course ? getTeachMethods(course.sections) : [];
  const courseKeyValue = pinnedKey(pinned);
  const missingChoices = course
    ? Object.entries(pinned.chosen).filter(
        ([teachMethod, sectionName]) =>
          Boolean(sectionName) &&
          !course.sections.some(
            (section) =>
              section.teachMethod === teachMethod && section.name === sectionName,
          ),
      )
    : [];
  const hasInvalidSelection = React.useMemo(() => {
    if (!course) {
      return true;
    }

    return Object.entries(pinned.chosen).some(([teachMethod, sectionName]) => {
      if (!sectionName) {
        return false;
      }

      const section = course.sections.find(
        (candidate) =>
          candidate.teachMethod === teachMethod && candidate.name === sectionName,
      );

      return section
        ? linkageViolationKeys.has(selectedConflictKey(pinned, section))
        : true;
    });
  }, [course, linkageViolationKeys, pinned]);

  return (
    <li className="space-y-2 px-4 py-4">
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="min-w-0 flex-1 truncate rounded-sm text-left text-sm outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
          onClick={() => onOpenCourse(pinned)}
        >
          <span className="font-semibold">{pinned.courseCode}</span>
          <span className="ml-2 text-muted-foreground">
            {course?.name ?? (catalogLoaded ? "Not in the current catalog" : null)}
          </span>
        </button>
        {hasInvalidSelection && course && (
          <span className="shrink-0 text-xs text-amber-700 dark:text-amber-400">
            Needs a change
          </span>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="-mr-1 text-muted-foreground"
          onClick={() => onUnpin(pinned.courseCode, pinned.sectionCode)}
        >
          <X />
          <span className="sr-only">Unpin {pinned.courseCode}</span>
        </Button>
      </div>
      {course && (
        <div className="space-y-1.5">
          {missingChoices.length > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              {missingChoices.map(([, name]) => name).join(", ")} is no longer
              offered. Choose a replacement.
            </p>
          )}
          {teachMethods.map((teachMethod) => {
            const selected = pinned.chosen[teachMethod] ?? null;
            const selectedSection = selected
              ? course.sections.find(
                  (section) =>
                    section.teachMethod === teachMethod && section.name === selected,
                )
              : undefined;
            const conflictKey = selectedSection
              ? selectedConflictKey(pinned, selectedSection)
              : null;
            const hasConflict = conflictKey ? conflictKeys.has(conflictKey) : false;
            const sections = sortSectionsByTime(
              course.sections.filter(
                (section) => section.teachMethod === teachMethod,
              ),
            );
            // Resolve the chosen sections of this course's OTHER teach methods so
            // linkage restrictions for this method's options can be evaluated.
            const selectedOthers = selectedOthersFor(
              course,
              pinned.chosen,
              teachMethod,
            );
            // The currently chosen section may itself be disallowed (e.g. user
            // picked a TUT then switched the linked LEC): drive the trigger's
            // invalid styling off that, but never let it block clearing.
            const chosenInvalid = selectedSection
              ? getSectionAvailability(selectedSection, selectedOthers).disabled
              : Boolean(selected);

            return (
              <div
                key={teachMethod}
                className="grid grid-cols-[2rem_minmax(0,1fr)] items-center gap-2"
              >
                <span className="text-xs text-muted-foreground">{teachMethod}</span>
                <SectionCombobox
                  label={`${pinned.courseCode} ${teachMethod}`}
                  sections={sections}
                  value={selected}
                  hasConflict={hasConflict}
                  invalid={chosenInvalid}
                  availabilityOf={(section) =>
                    getSectionAvailability(section, selectedOthers)
                  }
                  conflictOf={(section) =>
                    // Compare against the whole plan, including this course's
                    // OTHER teach-method choices (a TUT can clash with your own
                    // chosen LEC) — but never against this method's own slot.
                    sectionConflictsWithPlan(
                      section,
                      pinned.sectionCode,
                      "",
                      planSelectedSections.filter(
                        (entry) =>
                          !(
                            entry.courseKey === courseKeyValue &&
                            entry.teachMethod === teachMethod
                          ),
                      ),
                    )
                  }
                  onChoose={(sectionName) =>
                    onChoose(
                      pinned.courseCode,
                      pinned.sectionCode,
                      teachMethod,
                      sectionName,
                    )
                  }
                  onClear={() =>
                    onClearChoice(pinned.courseCode, pinned.sectionCode, teachMethod)
                  }
                />
              </div>
            );
          })}
        </div>
      )}
    </li>
  );
}

function SectionCombobox({
  label,
  sections,
  value,
  hasConflict,
  invalid = false,
  availabilityOf,
  conflictOf,
  onChoose,
  onClear,
}: {
  label: string;
  sections: readonly Section[];
  value: string | null;
  hasConflict: boolean;
  invalid?: boolean;
  availabilityOf?: (section: Section) => SectionAvailability;
  conflictOf: (section: Section) => PlanSelectedSection | null;
  onChoose: (sectionName: string) => void;
  onClear: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const selectedSection = value
    ? sections.find((section) => section.name === value) ?? null
    : null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={`${label} section: ${selectedSection ? formatSectionOption(selectedSection) : value ?? "Auto"}${hasConflict ? ", conflicts" : ""}`}
          className={cn(
            "h-8 w-full justify-between gap-2 border-transparent text-left bg-muted/60 px-2.5 text-[13px] font-normal shadow-none dark:border-transparent dark:bg-muted/60",
            hasConflict && "border-destructive dark:border-destructive",
            // Dashed, distinct from the red conflict outline; conflict wins if
            // both apply.
            !hasConflict &&
              invalid &&
              "border-dashed border-muted-foreground/60 dark:border-muted-foreground/60",
          )}
        >
          <span className="min-w-0 flex-1 truncate">
            {selectedSection ? (
              <>
                {selectedSection.name}
                <span className="ml-2 text-muted-foreground">
                  {formatSectionSummary(selectedSection)}
                </span>
                {isSectionWaitlisted(selectedSection) && (
                  <span className="ml-1.5 font-medium text-amber-700 dark:text-amber-400">
                    · WL
                  </span>
                )}
                {isSectionFull(selectedSection) && (
                  <span className="ml-1.5 font-medium text-destructive">
                    · Full
                  </span>
                )}
              </>
            ) : (
              <span className="text-muted-foreground">
                {value ? `${value} · no longer offered` : "Auto"}
              </span>
            )}
          </span>
          {hasConflict && (
            <span className="shrink-0 text-xs font-medium text-destructive">Conflict</span>
          )}
          <ChevronsUpDown className="size-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[var(--radix-popover-trigger-width)] min-w-[280px] p-0"
      >
        <Command>
          <CommandInput placeholder="Filter sections..." />
          <CommandList>
            <CommandEmpty>No sections match.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="__auto__ Auto let generator choose"
                onSelect={() => {
                  onClear();
                  setOpen(false);
                }}
              >
                <Check
                  className={cn(
                    "mr-2 size-4",
                    value ? "opacity-0" : "opacity-100",
                  )}
                />
                Auto, let the generator choose
              </CommandItem>
              {sections.map((section) => {
                const isSelected = value === section.name;
                // Availability supersedes the ad-hoc cancelled check (cancelled
                // is one of its reasons); fall back to the cancelled indicator
                // when no availability resolver is provided.
                const availability = availabilityOf
                  ? availabilityOf(section)
                  : section.cancelInd === "Y"
                    ? { disabled: true }
                    : { disabled: false };
                // Never disable the currently chosen option — the user must be
                // able to keep or re-pick it even when it's now disallowed.
                const disabled = availability.disabled && !isSelected;
                const conflict = availability.disabled ? null : conflictOf(section);

                return (
                  <CommandItem
                    key={section.name}
                    value={`${section.name} ${formatSectionOption(section)}`}
                    disabled={disabled}
                    onSelect={() => {
                      onChoose(section.name);
                      setOpen(false);
                    }}
                    className={cn(conflict && "text-destructive")}
                  >
                    <Check
                      className={cn(
                        "mr-2 size-4",
                        isSelected ? "opacity-100" : "opacity-0",
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span>
                        {formatSectionOption(section)}
                        {section.enrolmentInd && (
                          <span className="ml-1.5 text-muted-foreground">
                            · {section.enrolmentInd}
                          </span>
                        )}
                        {isSectionWaitlisted(section) && (
                          <span className="ml-1.5 font-medium text-amber-700 dark:text-amber-400">
                            · WL
                          </span>
                        )}
                        {isSectionFull(section) && (
                          <span className="ml-1.5 font-medium text-destructive">
                            · Full
                          </span>
                        )}
                        {conflict && (
                          <span className="ml-1 font-medium">(conflicts)</span>
                        )}
                        {availability.hint && (
                          <span className="ml-1 text-muted-foreground">
                            (TBA)
                          </span>
                        )}
                      </span>
                      {availability.disabled && availability.reason && (
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          {availability.reason}
                        </span>
                      )}
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function CatalogEmptyState({
  onUseDefaultSessions,
}: {
  onUseDefaultSessions: (() => void) | null;
}) {
  return (
    <div className="flex flex-1 items-center justify-center p-8">
      <div className="max-w-md space-y-2 text-center">
        <h2 className="text-lg font-semibold">No courses to show yet</h2>
        <p className="text-sm text-muted-foreground">
          {onUseDefaultSessions
            ? "This plan is set to sessions we don't have course data for. Switch it to the current school year to keep planning. Your pinned courses stay."
            : "The course catalog hasn't been loaded on this server. Check back soon."}
        </p>
        {onUseDefaultSessions && (
          <Button type="button" className="mt-2" onClick={onUseDefaultSessions}>
            Use the current school year
          </Button>
        )}
        {import.meta.env.DEV && (
          <p className="pt-2 text-xs text-muted-foreground">
            Dev: run <code>POST /api/admin/scrape</code> to build the catalog.
          </p>
        )}
      </div>
    </div>
  );
}

function CourseResultsSkeleton() {
  return (
    <div className="flex min-h-0 flex-col">
      <div className="overflow-hidden">
        {Array.from({ length: 12 }).map((_, index) => (
          <div
            key={index}
            style={{ height: RESULT_ROW_HEIGHT }}
            className="flex flex-col justify-center gap-2 border-b px-4"
          >
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3 w-32" />
          </div>
        ))}
      </div>
    </div>
  );
}

function InlineError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="flex items-start gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="font-medium text-destructive">Something went wrong</p>
        <p className="text-muted-foreground break-words">{message}</p>
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw />
          Retry
        </Button>
      </div>
    </div>
  );
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = React.useState(value);

  React.useEffect(() => {
    const timeoutId = window.setTimeout(() => setDebounced(value), delayMs);

    return () => window.clearTimeout(timeoutId);
  }, [delayMs, value]);

  return debounced;
}

function isCoursePinned(
  plan: Plan,
  courseCode: string,
  sectionCode: SectionCode,
): boolean {
  return plan.pinned.some(
    (pinned) =>
      pinned.courseCode === courseCode && pinned.sectionCode === sectionCode,
  );
}

function selectedConflictKey(pinned: PinnedCourse, section: Section): string {
  return `${pinnedKey(pinned)}:${section.teachMethod}:${section.name}`;
}

function toggleValue<T>(values: readonly T[], value: T): T[] {
  return values.includes(value)
    ? values.filter((entry) => entry !== value)
    : [...values, value];
}

function compareBreadthCodes(left: string, right: string): number {
  return breadthRank(left) - breadthRank(right);
}

function breadthRank(value: string): number {
  const match = value.match(/([1-5])$/);
  return match?.[1] ? Number.parseInt(match[1], 10) : Number.MAX_SAFE_INTEGER;
}

/** Time, place and seats: everything about a section except its name. */
function formatSectionSummary(section: Section): string {
  const firstMeeting = sortedMeetingTimes(section)[0];
  const meeting = firstMeeting ? formatMeetingTime(firstMeeting) : "TBA";
  const location = firstMeeting
    ? meetingLocationLabel(firstMeeting.building, section)
    : isOnlineOnlySection(section)
      ? ONLINE_LOCATION_LABEL
      : UNKNOWN_LOCATION_LABEL;

  return `${meeting} · ${location} · ${section.currentEnrolment}/${section.maxEnrolment}`;
}

function formatSectionOption(section: Section): string {
  return `${sectionTitle(section)} · ${formatSectionSummary(section)}`;
}

function detectPlanConflictKeys(
  plan: Plan,
  coursesByKey: Map<string, Course>,
): Set<string> {
  const selected = plan.pinned.flatMap((pinned) => {
    const course = coursesByKey.get(pinnedKey(pinned));

    if (!course) {
      return [];
    }

    return Object.entries(pinned.chosen).flatMap(([teachMethod, sectionName]) => {
      if (!sectionName) {
        return [];
      }

      const section = course.sections.find(
        (candidate) =>
          candidate.teachMethod === teachMethod && candidate.name === sectionName,
      );

      if (!section) {
        return [];
      }

      return [
        {
          pinned,
          section,
          course,
          key: selectedConflictKey(pinned, section),
        },
      ];
    });
  });
  const conflictKeys = new Set<string>();

  (["fall", "winter"] as const).forEach((term) => {
    const termSections = selected
      .filter((entry) => courseAppliesToTerm(entry.course.sectionCode, term))
      .map((entry) => ({
        key: entry.key,
        section: sectionForTerm(entry.section, term, entry.key),
      }))
      .filter((entry) => entry.section.meetingTimes.length > 0);
    const conflicts = detectConflicts(termSections.map((entry) => entry.section));

    conflicts.forEach((conflict) => {
      conflictKeys.add(conflict.first);
      conflictKeys.add(conflict.second);
    });
  });

  return conflictKeys;
}

function sectionForTerm(section: Section, term: Term, key: string): Section {
  return {
    ...section,
    name: key,
    meetingTimes: section.meetingTimes.filter((meeting) =>
      meetingAppliesToTerm(meeting, term),
    ),
  };
}

function meetingAppliesToTerm(meeting: MeetingTime, term: Term): boolean {
  try {
    const parsed = parseSessionCode(meeting.sessionCode);
    return parsed.term === "year" || parsed.term === term;
  } catch {
    return true;
  }
}

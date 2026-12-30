import { Link, createFileRoute } from "@tanstack/react-router";
import {
  formatForDisplay,
  useHotkeys,
  type RegisterableHotkey,
} from "@tanstack/react-hotkeys";
import { usePostHog } from "@posthog/react";
import { compareConflicts } from "@better-ttb/generator";
import type {
  CandidateTimetable,
  CourseInput,
  GenerationResult,
  GeneratorConfig,
  RuleConfig,
} from "@better-ttb/generator";
import type {
  Course,
  DayNumber,
  Section,
  TeachMethod,
} from "@better-ttb/shared";
import { isSectionFull, isSectionWaitlisted } from "@better-ttb/shared";
import {
  Check,
  ChevronRight,
  Footprints,
  Redo2,
  Undo2,
  Wand2,
  X,
} from "lucide-react";
import * as React from "react";

import { AppHeader } from "@/components/app-header";
import { MobileNav } from "@/components/app-nav";
import { CourseDetailSheet } from "@/components/course/course-detail-sheet";
import { CohortReview, EngSciCohort } from "@/components/engsci-cohort";
import { cohortLectures } from "@/lib/engsci-cohort";
import { ElectiveFinder } from "@/components/timetable/elective-finder";
import { PlanRequirements } from "@/components/timetable/plan-check";
import { RuleEditor } from "@/components/timetable/rule-editor";
import { NoticeList, type Notice } from "@/components/timetable/notice-list";
import { WeekGrid, walkConnectorTone } from "@/components/timetable/WeekGrid";
import {
  GeneratePanelBody,
  candidateKey,
} from "@/components/timetable/GeneratePanelContent";
import { BUILDING_INDEX } from "@/lib/buildings";
import { findTightTransferDay } from "@/lib/itinerary";
import { sectionTopic } from "@/lib/meeting-notes";
import {
  buildAlternativeDraftBlocks,
  linkageImpact,
  walkFromPreviousBlock,
  type WalkFromPreviousBlock,
} from "@/lib/section-alternatives";
import { buildWalkSecondsMap } from "@/lib/walk-matrix";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { buildingsData as buildings } from "@/lib/buildings";
import {
  blockedWindowsFromRules,
  ensureBlockedTimesRule,
  toggleBlockedCell,
} from "@/lib/generator-prefs";
import { useRequisiteGraph } from "@/lib/requisites/use-graph";
import { TERMS, TERM_LABELS, otherTerm, resolveCourseKey } from "@/lib/term";
import {
  applyCandidateSelections,
  activeMeetingsForTerm,
  buildGeneratorCourseInputs,
  buildTermBlocks,
  courseAppliesToTerm,
  courseKey,
  detectLinkageViolationSectionKeys,
  findPlanSelectionIssues,
  fixedSectionsForTerm,
  getActivePlanCourses,
  hasInterCampusCommute,
  optionalActivities,
  pinnedKey,
  planForTerm,
  planSelectedFromTimetableSections,
  selectedSectionKey,
  selectedSectionsFromCandidate,
  selectedSectionsFromPlan,
  type PlanSelectedSection,
  type SelectedTimetableSection,
  type Term,
  type TimetableBlock,
} from "@/lib/timetable";
import { useActivePlan, useCoursesByKey } from "@/lib/use-active-plan";
import { cn } from "@/lib/utils";
import { useCatalogForPlan } from "@/lib/use-catalog";
import { useCatalogStore } from "@/stores/catalog";
import {
  createDefaultGeneratorPrefs,
  selectCanRedo,
  selectCanUndo,
  type GeneratorPrefs,
  type GeneratorSortKey,
  type Plan,
  usePlanStore,
} from "@/stores/plan";
import { useTermStore } from "@/stores/term";
import type {
  GeneratorWorkerMessage,
  GeneratorWorkerRequest,
} from "@/workers/generator-contract";

export const Route = createFileRoute("/timetable")({
  head: () => ({ meta: [{ title: "Timetable · better-ttb" }] }),
  component: TimetableRoute,
});

interface BuildingRecord {
  code: string;
  lat: number;
  lng: number;
}

interface AltTarget {
  courseKey: string;
  teachMethod: TeachMethod;
  sectionName: string;
}

interface SlotPickerState {
  options: Section[];
  walkByName: Map<string, WalkFromPreviousBlock | null>;
}

const buildingCoordinates = Object.fromEntries(
  (buildings as BuildingRecord[]).map((building) => [
    building.code,
    { lat: building.lat, lng: building.lng },
  ]),
);

function dialogIsOpen(): boolean {
  return document.querySelector('[role="dialog"]') !== null;
}

function TimetableRoute() {
  const posthog = usePostHog();
  const status = useCatalogStore((state) => state.status);
  const catalog = useCatalogStore((state) => state.catalog);
  const catalogError = useCatalogStore((state) => state.error);
  const refreshCatalogCourse = useCatalogStore((state) => state.refreshCourse);
  const choose = usePlanStore((state) => state.choose);
  const chooseMany = usePlanStore((state) => state.chooseMany);
  const createVariation = usePlanStore((state) => state.createVariation);
  const clearChoice = usePlanStore((state) => state.clearChoice);
  const pinCourse = usePlanStore((state) => state.pin);
  const unpinCourse = usePlanStore((state) => state.unpin);
  const resetTermChoices = usePlanStore((state) => state.resetTermChoices);
  const undoSelections = usePlanStore((state) => state.undo);
  const redoSelections = usePlanStore((state) => state.redo);
  const hasUndoStep = usePlanStore(selectCanUndo);
  const hasRedoStep = usePlanStore(selectCanRedo);
  const updatePlanPrefs = usePlanStore((state) => state.updatePlanPrefs);
  const activePlan = useActivePlan();
  const activePlanId = activePlan.id;
  const generatorPrefs = React.useMemo(
    () => activePlan.prefs.generator ?? createDefaultGeneratorPrefs(),
    [activePlan.prefs.generator],
  );
  const term = useTermStore((state) => state.term);
  const setTerm = useTermStore((state) => state.setTerm);
  const [panelOpen, setPanelOpen] = React.useState(true);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const mobileTrigger = React.useRef<HTMLButtonElement>(null);
  const panelHeading = React.useRef<HTMLHeadingElement>(null);
  const wasMobileOpen = React.useRef(false);
  React.useEffect(() => {
    if (mobileOpen) panelHeading.current?.focus();
    else if (wasMobileOpen.current) mobileTrigger.current?.focus();
    wasMobileOpen.current = mobileOpen;
  }, [mobileOpen]);
  const [omitted, setOmitted] = React.useState<ReadonlySet<string>>(() => new Set());
  const [blockoutMode, setBlockoutMode] = React.useState(false);
  const [selectedCourseKey, setSelectedCourseKey] = React.useState<string | null>(null);
  const [refreshingCourseKey, setRefreshingCourseKey] = React.useState<
    string | null
  >(null);
  const [refreshError, setRefreshError] = React.useState<{
    courseKey: string;
    message: string;
  } | null>(null);
  const [workerState, setWorkerState] = React.useState<"idle" | "running" | "done" | "error">("idle");
  const [workerError, setWorkerError] = React.useState<string | null>(null);
  const [generationResult, setGenerationResult] = React.useState<GenerationResult | null>(null);
  const [fallback, setFallback] = React.useState(false);
  const [preview, setPreview] = React.useState<{
    candidate: CandidateTimetable;
    previous: CandidateTimetable | null;
  } | null>(null);
  const previewCandidate = preview?.candidate ?? null;
  function setPreviewCandidate(candidate: CandidateTimetable | null) {
    setPreview(current => current?.candidate === candidate ? current :
      candidate && { candidate, previous: current?.candidate ?? null });
  }
  const [altTarget, setAltTarget] = React.useState<AltTarget | null>(null);
  const [slotPicker, setSlotPicker] = React.useState<SlotPickerState | null>(null);
  const workerRef = React.useRef<Worker | null>(null);
  useCatalogForPlan(activePlan);
  const coursesByKey = useCoursesByKey();

  React.useEffect(() => {
    setOmitted(new Set());
  }, [activePlanId, term]);

  // Background refresh replaces the entire catalogue, including unchanged
  // courses. Only invalidate a search for data that affects this plan. Seats
  // can update in place unless a section crosses the full/waitlist threshold.
  const generationInputs = React.useMemo(() => JSON.stringify([
    generatorPrefs.rules,
    activePlan.pinned.map(pin => {
      const course = coursesByKey.get(pinnedKey(pin));
      return [pin, course?.cancelInd, course?.primaryTeachMethod, course?.notes,
        course?.sections.map(s => [
          s.name, s.teachMethod, s.sectionNumber, s.meetingTimes, s.instructors, s.deliveryModes,
          s.cancelInd, s.openLimitInd, isSectionFull(s), isSectionWaitlisted(s), s.notes,
          s.linkedMeetingSections, s.requiredPractical, s.recommendedPartner,
        ])];
    }),
  ]), [activePlan.pinned, coursesByKey, generatorPrefs.rules]);

  React.useEffect(() => {
    setWorkerState("idle");
    setWorkerError(null);
    setGenerationResult(null);
    setPreview(null);
    setAltTarget(null);
    setSlotPicker(null);
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, [activePlanId, generationInputs, omitted, term]);

  React.useEffect(() => {
    if (previewCandidate) {
      setAltTarget(null);
      setSlotPicker(null);
    }
  }, [previewCandidate]);

  React.useEffect(() => {
    if (!altTarget) {
      return;
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setAltTarget(null);
        setSlotPicker(null);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [altTarget]);

  // Mod maps to Cmd on macOS and Ctrl elsewhere. ignoreInputs keeps the plan
  // out of it while the caret is in a text field, where Mod+Z means "undo my
  // typing" (renaming a plan, editing a rule). A dialog on top has its own undo.
  useHotkeys(
    [
      {
        hotkey: "Mod+Z",
        callback: () => {
          if (!dialogIsOpen()) undoSelectionChange();
        },
      },
      {
        hotkey: "Mod+Shift+Z",
        callback: () => {
          if (!dialogIsOpen()) redoSelectionChange();
        },
      },
      {
        hotkey: "Mod+Y",
        callback: () => {
          if (!dialogIsOpen()) redoSelectionChange();
        },
      },
    ],
    { ignoreInputs: true },
  );

  const graph = useRequisiteGraph(catalog?.courses);
  const termPlan = React.useMemo(
    () => planForTerm(activePlan, term),
    [activePlan, term],
  );
  const termCourses = React.useMemo(
    () => getActivePlanCourses(termPlan, coursesByKey),
    [coursesByKey, termPlan],
  );
  const activityChoices = termPlan.pinned.flatMap(pin => {
    const course = coursesByKey.get(pinnedKey(pin));
    return course ? optionalActivities(course, pin).map(method => ({
      id: pinnedKey(pin) + ":" + method,
      label: course.code + " " + method,
    })) : [];
  });
  const visibleSelections = React.useMemo(() => {
    const planned = selectedSectionsFromPlan(activePlan, coursesByKey);

    if (!previewCandidate) {
      return planned;
    }

    // A candidate only covers this term; the other term's half-courses stay as
    // planned so its conflicts are still judged against the whole plan.
    return [
      ...planned.filter(
        (selected) => !courseAppliesToTerm(selected.course.sectionCode, term),
      ),
      ...selectedSectionsFromCandidate(termPlan, coursesByKey, previewCandidate),
    ];
  }, [activePlan, coursesByKey, previewCandidate, term, termPlan]);
  const changedSections = React.useMemo(() => {
    if (!preview?.previous) return undefined;
    const previous = new Set(selectedSectionsFromCandidate(termPlan, coursesByKey, preview.previous)
      .map(section => section.key));
    return new Set(visibleSelections
      .filter(s => courseAppliesToTerm(s.course.sectionCode, term) && !previous.has(s.key))
      .map(s => s.key));
  }, [coursesByKey, preview, term, termPlan, visibleSelections]);
  const previewCohort = previewCandidate && (
    <CohortReview lectures={cohortLectures(termPlan.pinned, coursesByKey).map(pin => ({
      ...pin,
      chosen: { LEC: visibleSelections.find(s => s.courseKey === pinnedKey(pin) && s.teachMethod === "LEC")?.section.name ?? null },
    }))} />
  );
  const disallowedSectionKeys = React.useMemo(
    () =>
      detectLinkageViolationSectionKeys(
        planSelectedFromTimetableSections(visibleSelections),
      ),
    [visibleSelections],
  );
  const termData = React.useMemo(
    () => ({
      fall: buildTermBlocks(visibleSelections, "fall", {
        preview: Boolean(previewCandidate),
        disallowedSectionKeys,
      }),
      winter: buildTermBlocks(visibleSelections, "winter", {
        preview: Boolean(previewCandidate),
        disallowedSectionKeys,
      }),
    }),
    [disallowedSectionKeys, previewCandidate, visibleSelections],
  );
  const tightTransferDay = React.useMemo(
    () => findTightTransferDay(visibleSelections, BUILDING_INDEX, term),
    [term, visibleSelections],
  );
  const missingSelectionCount = React.useMemo(
    () =>
      // Until the catalog arrives every pinned course looks missing.
      coursesByKey.size > 0
        ? findPlanSelectionIssues(termPlan, coursesByKey).length
        : 0,
    [coursesByKey, termPlan],
  );
  const selectedCourse = selectedCourseKey ? coursesByKey.get(selectedCourseKey) ?? null : null;
  const planSelectedSections = React.useMemo(
    () =>
      planSelectedFromTimetableSections(
        selectedSectionsFromPlan(activePlan, coursesByKey),
      ),
    [activePlan, coursesByKey],
  );
  const altTargetCourse = altTarget
    ? coursesByKey.get(altTarget.courseKey) ?? null
    : null;
  const altTargetPinned = altTarget
    ? activePlan.pinned.find((entry) => pinnedKey(entry) === altTarget.courseKey) ?? null
    : null;
  const altDraftBlocks = React.useMemo(() => {
    if (!altTarget || !altTargetCourse || !altTargetPinned || previewCandidate) {
      return [];
    }

    return buildAlternativeDraftBlocks(
      altTargetCourse,
      altTarget.courseKey,
      altTarget.teachMethod,
      altTargetPinned.chosen,
      term,
      planSelectedSections,
    );
  }, [
    altTarget,
    altTargetCourse,
    altTargetPinned,
    planSelectedSections,
    previewCandidate,
    term,
  ]);
  const visibleGridBlocks = React.useMemo(
    () => [...termData[term].blocks, ...altDraftBlocks],
    [altDraftBlocks, term, termData],
  );
  const highlightedSectionKey =
    altTarget && altTargetCourse
      ? selectedSectionKey(
          { courseCode: altTargetCourse.code, sectionCode: altTargetCourse.sectionCode },
          altTarget.teachMethod,
          altTarget.sectionName,
        )
      : null;
  const selectedCoursePinned = selectedCourse
    ? activePlan.pinned.some(
        (entry) =>
          entry.courseCode === selectedCourse.code &&
          entry.sectionCode === selectedCourse.sectionCode,
      )
    : false;
  const blockedWindows = React.useMemo(
    () => blockedWindowsFromRules(generatorPrefs.rules),
    [generatorPrefs.rules],
  );
  const sortedCandidates = React.useMemo(
    () => sortCandidates(generationResult?.candidates ?? [], generatorPrefs.sort, term),
    [generationResult?.candidates, generatorPrefs.sort, term],
  );
  const previewKey = previewCandidate ? candidateKey(previewCandidate) : null;

  function setGeneratorPrefs(updater: (prefs: GeneratorPrefs) => GeneratorPrefs) {
    updatePlanPrefs(activePlan.id, (prefs) => ({
      ...prefs,
      generator: updater(prefs.generator ?? createDefaultGeneratorPrefs()),
    }));
  }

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

  function setRules(rules: RuleConfig[]) {
    setGeneratorPrefs((prefs) => ({ ...prefs, rules }));
  }

  function setSort(sort: GeneratorSortKey) {
    setGeneratorPrefs((prefs) => ({ ...prefs, sort }));
  }

  function toggleBlockoutMode() {
    if (!blockoutMode) {
      if (!generatorPrefs.rules.some(rule => rule.kind === "blocked-times")) {
        setRules(ensureBlockedTimesRule(generatorPrefs.rules));
      }
      setMobileOpen(false);
    }

    setBlockoutMode((current) => !current);
  }

  function paintBlockedCell(day: DayNumber, startMillis: number, endMillis: number) {
    setRules(toggleBlockedCell(generatorPrefs.rules, day, startMillis, endMillis));
  }

  function runGenerator(allowConflicts = false) {
    const courses = buildGeneratorCourseInputs(activePlan, coursesByKey, term, omitted);
    setBlockoutMode(false);
    setFallback(allowConflicts);
    setGenerationResult(null);
    setPreviewCandidate(null);

    const started = performance.now();
    const context = { course_count: courses.length, term, rule_count: generatorPrefs.rules.length };
    const duration = () => Math.round(performance.now() - started);
    function fail(reason: string, message: string) {
      posthog.capture("timetable_generation_failed", { ...context, reason, duration_ms: duration() });
      setWorkerError(message);
      setWorkerState("error");
      workerRef.current?.terminate();
      workerRef.current = null;
    }

    if (missingSelectionCount || courses.length !== termPlan.pinned.length) {
      fail("missing_sections", "Check missing courses and sections in Build before generating.");
      return;
    }
    if (courses.length === 0) {
      fail("no_courses", `Pin a ${TERM_LABELS[term].toLowerCase()} course before generating.`);
      return;
    }

    workerRef.current?.terminate();
    // Only flatten walk-matrix pairs among the buildings that actually appear in
    // this plan's courses, keeping the worker message small.
    const walkSeconds = buildWalkSecondsMap(buildingCodesFromCourseInputs(courses));
    const request: GeneratorWorkerRequest = {
      type: "generate",
      id: createRequestId(),
      courses,
      config: {
        term,
        allowConflicts,
        fixedSections: fixedSectionsForTerm(activePlan, coursesByKey, term),
        rules: generatorPrefs.rules,
        maxResults: 12,
        maxCombinations: 500_000,
        buildings: buildingCoordinates,
        walkSeconds,
      } satisfies GeneratorConfig,
    };
    posthog.capture("timetable_generated", context);
    let worker: Worker;
    try {
      worker = new Worker(new URL("../workers/generator.worker.ts", import.meta.url), {
        type: "module",
      });
    } catch {
      fail("startup", "Could not start the timetable generator.");
      return;
    }

    workerRef.current = worker;
    setWorkerState("running");
    setWorkerError(null);

    function workerFailed() {
      if (workerRef.current === worker) fail("worker", "The timetable generator stopped unexpectedly.");
    }
    worker.addEventListener("error", workerFailed);
    worker.addEventListener("messageerror", workerFailed);

    worker.addEventListener("message", (event: MessageEvent<GeneratorWorkerMessage>) => {
      if (workerRef.current !== worker || event.data.id !== request.id) {
        return;
      }

      if (event.data.type === "started") {
        setWorkerState("running");
        return;
      }

      if (event.data.type === "done") {
        posthog.capture("timetable_generation_completed", {
          ...context,
          duration_ms: duration(),
          result_count: event.data.result.candidates.length,
        });
        setGenerationResult(event.data.result);
        setPreviewCandidate(sortCandidates(event.data.result.candidates, generatorPrefs.sort, term)[0] ?? null);
        setWorkerState("done");
        worker.terminate();
        workerRef.current = null;
        return;
      }

      fail("generator", event.data.message);
    });

    try {
      worker.postMessage(request);
    } catch {
      workerFailed();
    }
  }

  function applyPreview() {
    if (!previewCandidate) {
      return;
    }

    posthog.capture("generated_candidate_applied", {
      candidate_score: previewCandidate.score,
    });

    // One store update (one localStorage write) instead of one per selection,
    // so other tabs receive a single storage event rather than a burst.
    chooseMany(applyCandidateSelections(termPlan, coursesByKey, previewCandidate));
    setMobileOpen(false);
    setPreviewCandidate(null);
  }

  function saveVariation(candidate: CandidateTimetable): string | null {
    const variation = createVariation(activePlan.id, {
      selections: applyCandidateSelections(termPlan, coursesByKey, candidate),
      open: false,
    });
    posthog.capture("plan_variation_created", { source: "generator" });

    return variation?.name ?? null;
  }

  function commitSwitch(sectionName: string) {
    if (!altTarget || !altTargetCourse || !altTargetPinned) {
      return;
    }

    const candidate = altTargetCourse.sections.find(
      (section) =>
        section.teachMethod === altTarget.teachMethod &&
        section.name === sectionName,
    );

    if (!candidate) {
      return;
    }

    const impact = linkageImpact(
      altTargetCourse,
      altTarget.courseKey,
      altTargetPinned.chosen,
      altTarget.teachMethod,
      candidate,
      planSelectedSections,
    );
    const baseSelection = {
      courseCode: altTargetCourse.code,
      sectionCode: altTargetCourse.sectionCode,
    };

    chooseMany([
      {
        ...baseSelection,
        teachMethod: altTarget.teachMethod,
        sectionName,
      },
      ...impact.clears.map((teachMethod) => ({
        ...baseSelection,
        teachMethod,
        sectionName: null,
      })),
      ...impact.autoPicks.map((autoPick) => ({
        ...baseSelection,
        teachMethod: autoPick.teachMethod,
        sectionName: autoPick.sectionName,
      })),
    ]);

    posthog.capture("section_switched_via_grid", {
      course_code: altTargetCourse.code,
      teach_method: altTarget.teachMethod,
      cleared_count: impact.clears.length,
      autopicked_count: impact.autoPicks.length,
    });

    setAltTarget(null);
    setSlotPicker(null);
  }

  function openSlotPicker(block: TimetableBlock) {
    if (!altTarget || !altTargetCourse) {
      return;
    }

    const optionNames = new Set(block.draftOptions ?? []);
    const options = altTargetCourse.sections.filter(
      (section) =>
        section.teachMethod === altTarget.teachMethod &&
        optionNames.has(section.name),
    );

    if (options.length === 0) {
      return;
    }

    if (options.length === 1) {
      commitSwitch(options[0]!.name);
      return;
    }

    const enrolledBlocks = termData[term].blocks.filter(
      (entry) =>
        !(
          entry.courseKey === altTarget.courseKey &&
          entry.teachMethod === altTarget.teachMethod
        ),
    );
    const walkByName = new Map<string, WalkFromPreviousBlock | null>();

    for (const option of options) {
      const meeting = activeMeetingsForTerm(option, term).find(
        (time) =>
          time.start.day === block.day &&
          time.start.millisofday === block.startMillis &&
          time.end.millisofday === block.endMillis,
      );
      walkByName.set(
        option.name,
        walkFromPreviousBlock(
          enrolledBlocks,
          block,
          meeting?.building.buildingCode ?? "",
          meeting?.alternateWeeks,
        ),
      );
    }

    setSlotPicker({
      options: [...options].sort((left, right) =>
        compareWalkOptions(left, right, walkByName),
      ),
      walkByName,
    });
  }

  function handleBlockClick(block: TimetableBlock) {
    if (block.draft) {
      openSlotPicker(block);
      return;
    }

    if (altTarget) {
      setAltTarget(null);
      setSlotPicker(null);
      return;
    }

    setSelectedCourseKey(block.courseKey);
  }

  function handleBlockAltAction(block: TimetableBlock) {
    if (block.draft || block.preview) {
      return;
    }

    setSelectedCourseKey(null);
    setSlotPicker(null);
    setAltTarget({
      courseKey: block.courseKey,
      teachMethod: block.teachMethod,
      sectionName: block.sectionName,
    });
  }

  function undoSelectionChange() {
    // A preview is not in the plan yet, so there is nothing in the history to
    // step back to: undo simply drops it, which is what the grid shows.
    if (previewCandidate) {
      setPreviewCandidate(null);
      return;
    }

    if (!undoSelections()) {
      return;
    }

    closeSwitchUi();
    posthog.capture("timetable_selection_undone");
  }

  function redoSelectionChange() {
    // A preview covers the grid with sections that are not in the plan, so a
    // redo underneath it would be invisible and then be overwritten by Apply.
    // Undo takes the preview back; redo waits until it is resolved.
    if (previewCandidate || !redoSelections()) {
      return;
    }

    closeSwitchUi();
    posthog.capture("timetable_selection_redone");
  }

  // The switch flow points at a section that undo/redo may have just replaced,
  // so both close it rather than leaving stale draft blocks on the grid.
  function closeSwitchUi() {
    setAltTarget(null);
    setSlotPicker(null);
  }

  const notices = buildNotices();

  function buildNotices(): Notice[] {
    const list: Notice[] = [];
    const other = otherTerm(term);
    const hasConflict = (entry: Term) =>
      termData[entry].blocks.some((block) => block.conflict);
    const hasDisallowed = (entry: Term) =>
      termData[entry].blocks.some((block) => block.disallowed);

    if (hasInterCampusCommute(termData[term].blocks)) {
      list.push({ key: "commute", text: "You have classes on different campuses on the same day. Check transit times, since walking times leave out that trip." });
    }

    if (catalogError) {
      list.push({ key: "catalog", text: "Couldn't check for course updates, so seats and times may be out of date." });
    }

    if (status === "empty") {
      list.push({ key: "empty", text: "Course data isn't available for this plan yet." });
    }

    for (const pair of termData[term].possibleConflicts) {
      list.push({ key: `possible-${pair}`, text: `${pair} may overlap. Check the dates in the course syllabi.` });
    }

    if (hasConflict(term)) {
      list.push({
        key: "conflict",
        tone: "error",
        text: "Some classes overlap. They're outlined in red.",
      });
    }

    if (hasDisallowed(term)) {
      list.push({
        key: "linkage",
        text: "Greyed classes have to be taken with a different lecture or tutorial.",
      });
    }

    if (missingSelectionCount > 0) {
      list.push({
        key: "missing",
        text: `${missingSelectionCount} ${
          missingSelectionCount === 1 ? "section you picked is" : "sections you picked are"
        } no longer offered. Choose a replacement in Build.`,
      });
    }

    if (tightTransferDay !== null) {
      list.push({
        key: "walk",
        text: "A walk between back-to-back classes won't fit in the break.",
        action: (
          <Link
            to="/map"
            search={{ day: tightTransferDay }}
            className="font-medium underline underline-offset-4"
          >
            See the walk
          </Link>
        ),
      });
    }

    if (hasConflict(other) || hasDisallowed(other)) {
      list.push({
        key: "other-term",
        text: `${TERM_LABELS[other]} has sections that don't work together.`,
        action: (
          <button
            type="button"
            className="font-medium underline underline-offset-4"
            onClick={() => setTerm(other)}
          >
            Go to {TERM_LABELS[other].toLowerCase()}
          </button>
        ),
      });
    }

    return list;
  }

  return (
    <TooltipProvider>
      <main className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
        <AppHeader />

        <div
          className="grid min-h-0 flex-1 grid-cols-1 pb-16 md:pb-0 md:grid-cols-[var(--tt-cols)]"
          style={
            {
              "--tt-cols": panelOpen
                ? "minmax(0,1fr) minmax(340px,390px)"
                : "minmax(0,1fr) 44px",
            } as React.CSSProperties
          }
        >
          <section className={cn("min-h-0 overflow-y-auto p-4", mobileOpen && "hidden md:block")}>
            <div className="mx-auto flex w-full min-w-0 max-w-7xl flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="mr-auto text-lg font-semibold">{TERM_LABELS[term]} timetable</h1>
                {!previewCandidate && !altTarget && <ElectiveFinder />}
                <UndoRedoButtons
                  previewing={Boolean(previewCandidate)}
                  canUndo={hasUndoStep}
                  canRedo={hasRedoStep}
                  onUndo={undoSelectionChange}
                  onRedo={redoSelectionChange}
                />
              </div>

              {previewCohort ?? (!altTarget && <EngSciCohort />)}
              <NoticeList notices={notices} />
              {graph && activePlan.pinned.length > 0 && (
                <PlanRequirements
                  key={activePlan.id}
                  graph={graph}
                  selected={planSelectedSections}
                  onOpenCourse={setSelectedCourseKey}
                />
              )}
              {previewCandidate && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed px-3 py-2">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <p className="text-sm">
                      <span className="font-medium">Previewing an option.</span>{" "}
                      <span className="text-muted-foreground">Not in your plan yet.</span>
                    </p>
                    {!!changedSections?.size && <ChangedSectionLegend />}
                  </div>
                  <div className={cn("flex items-center gap-2", panelOpen && "md:hidden")}>
                    <Button type="button" size="sm" onClick={applyPreview}>
                      <Check />
                      Apply
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setPreviewCandidate(null)}
                    >
                      <X />
                      Discard
                    </Button>
                  </div>
                </div>
              )}
              {altTarget && altTargetCourse && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed px-3 py-2">
                  <div>
                    <p className="text-sm font-medium">
                      Switching {altTargetCourse.code} {altTarget.teachMethod}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {altDraftBlocks.length > 0
                        ? "Pick one of the dashed blocks."
                        : "No other sections are offered this term."}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setAltTarget(null);
                      setSlotPicker(null);
                    }}
                  >
                    <X />
                    Cancel
                  </Button>
                </div>
              )}

              <WeekGrid
                blocks={visibleGridBlocks}
                changedSectionKeys={changedSections}
                blockedWindows={blockedWindows}
                blockoutEnabled={blockoutMode}
                highlightSectionKey={highlightedSectionKey}
                onBlockAltAction={handleBlockAltAction}
                onPaintCell={paintBlockedCell}
                onBlockClick={handleBlockClick}
              />
              {!previewCandidate && <GridActionLegend />}

              <UnscheduledList unscheduled={termData[term].unscheduled} />
            </div>
          </section>

          <aside className={cn(
            "min-h-0 min-w-0 flex-col border-l bg-background",
            mobileOpen ? "flex" : "hidden",
            panelOpen ? "md:flex" : "md:hidden",
          )}>
            <div className="flex items-center justify-between px-4 py-2">
              <h2 ref={panelHeading} tabIndex={-1} className="text-sm font-semibold">Generate</h2>
              <Button type="button" variant="ghost" size="sm" className="md:hidden" onClick={() => setMobileOpen(false)}>
                {previewCandidate ? "View full week" : "Back to timetable"}
              </Button>
              <Button type="button" variant="ghost" size="icon-sm" className="hidden md:inline-flex" onClick={() => setPanelOpen(false)}>
                <ChevronRight />
                <span className="sr-only">Collapse generator</span>
              </Button>
            </div>
            {mobileOpen && previewCandidate && (
              <div className="mx-3 max-h-[36dvh] shrink-0 overflow-y-auto md:hidden">
                {previewCohort}
                {!!changedSections?.size && <ChangedSectionLegend />}
                <WeekGrid
                  compact
                  labelled
                  blocks={visibleGridBlocks}
                  blockedWindows={blockedWindows}
                  changedSectionKeys={changedSections}
                />
              </div>
            )}
            <div className="min-h-0 flex-1 scroll-pb-20 overflow-y-auto">
              <GeneratePanelBody
                activePlan={termPlan}
                courses={termCourses}
                term={term}
                blockedWindows={blockedWindows}
                blockoutMode={blockoutMode}
                workerState={workerState}
                workerError={workerError}
                result={generationResult}
                sort={generatorPrefs.sort}
                sortedCandidates={sortedCandidates}
                previewKey={previewKey}
                renderLockedChoices={() => (
                  <LockedChoicesHint
                    activePlan={termPlan}
                    courses={termCourses}
                    term={term}
                    onReset={() => resetTermChoices(term)}
                  />
                )}
                renderRuleEditor={() => (
                  <RuleEditor rules={generatorPrefs.rules} onRulesChange={setRules} />
                )}
                activities={activityChoices.length > 0 && (
                  <fieldset className="grid gap-1 text-sm">
                    <legend className="font-medium">Include optional activities</legend>
                    <div className="flex flex-wrap gap-x-4">
                      {activityChoices.map(({ id, label }) => (
                        <label key={id} className="flex min-h-10 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={!omitted.has(id)}
                            onChange={event => {
                              const next = new Set(omitted);
                              if (event.currentTarget.checked) next.delete(id);
                              else next.add(id);
                              setOmitted(next);
                            }}
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Check with your department before skipping one.
                    </p>
                  </fieldset>
                )}
                onRun={() => runGenerator()}
                {...(!fallback && { onRunFallback: () => runGenerator(true) })}
                onToggleBlockout={toggleBlockoutMode}
                onPreviewCandidate={setPreviewCandidate}
                onApplyPreview={applyPreview}
                onDiscardPreview={() => setPreviewCandidate(null)}
                onSaveVariation={saveVariation}
                onSortChange={setSort}
              />
            </div>
          </aside>
          {!panelOpen && (
            <aside className="hidden items-start justify-center border-l bg-background p-2 md:flex">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button type="button" variant="ghost" size="icon-sm" onClick={() => setPanelOpen(true)}>
                    <Wand2 />
                    <span className="sr-only">Open generator</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Open generator</TooltipContent>
              </Tooltip>
            </aside>
          )}
        </div>

        {!mobileOpen && (
          <Button
            ref={mobileTrigger}
            type="button"
            className="fixed right-4 bottom-20 z-40 shadow-lg md:hidden"
            onClick={() => setMobileOpen(true)}
          >
            <Wand2 />
            {sortedCandidates.length ? "Options" : "Generate"}
          </Button>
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
          pinned={selectedCoursePinned}
          graph={graph}
          onChoose={choose}
          onClearChoice={clearChoice}
          onOpenChange={(open) => {
            if (!open) {
              setSelectedCourseKey(null);
            }
          }}
          onPin={(course) => pinCourse(course.code, course.sectionCode)}
          onUnpin={(course) => unpinCourse(course.code, course.sectionCode)}
          onRefresh={refreshCourseData}
          onOpenCourse={(code) => {
            const resolved = resolveCourseKey(code, coursesByKey, term);
            if (resolved) {
              setSelectedCourseKey(resolved);
            }
          }}
        />

        <SlotPickerDialog
          slotPicker={slotPicker}
          course={altTargetCourse}
          chosen={altTargetPinned?.chosen ?? {}}
          target={altTarget}
          planSelectedSections={planSelectedSections}
          onChoose={commitSwitch}
          onOpenChange={(open) => {
            if (!open) {
              setSlotPicker(null);
            }
          }}
        />

        <MobileNav />
      </main>
    </TooltipProvider>
  );
}

/** Explains the dashed outline the grid gives sections that just changed. */
function ChangedSectionLegend() {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <span
        aria-hidden="true"
        className="size-3 rounded-sm border-2 border-dashed border-muted-foreground"
      />
      Changed since the last preview
    </p>
  );
}

// Sections the user picked are locked by the generator, so this says how many
// will stay put and offers to release them.
function LockedChoicesHint({
  activePlan,
  courses,
  term,
  onReset,
}: {
  /** The active plan and its courses, narrowed to `term`. */
  activePlan: Plan;
  courses: Course[];
  term: Term;
  onReset: () => void;
}) {
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const termName = TERM_LABELS[term].toLowerCase();

  if (activePlan.pinned.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        Pin {termName} courses in Build first.
      </p>
    );
  }

  let locked = 0;
  let total = 0;
  let hasLockedYearCourse = false;

  for (const course of courses) {
    const chosen = activePlan.pinned.find(
      (entry) => pinnedKey(entry) === courseKey(course),
    )?.chosen;
    const methods = new Set(course.sections.map((section) => section.teachMethod));
    const lockedHere = [...methods].filter((method) => chosen?.[method]).length;

    locked += lockedHere;
    total += methods.size;
    hasLockedYearCourse ||= course.sectionCode === "Y" && lockedHere > 0;
  }

  if (locked === 0) {
    return null;
  }

  return (
    <div className="text-xs text-muted-foreground">
      {locked === total
        ? "You've picked every section, so there's nothing left to generate. "
        : `Keeps the ${locked} ${locked === 1 ? "section" : "sections"} you've picked. `}
      <button
        type="button"
        className="font-medium text-foreground underline underline-offset-4"
        onClick={() => setConfirmOpen(true)}
      >
        Set all to Auto
      </button>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Set all {termName} sections to Auto?</DialogTitle>
            <DialogDescription>
              This clears the {locked} {locked === 1 ? "section" : "sections"} you&apos;ve
              picked so the generator can choose them. Your courses stay pinned
              {hasLockedYearCourse
                ? ", and full-year courses are cleared in both terms."
                : `, and ${TERM_LABELS[otherTerm(term)].toLowerCase()} isn't affected.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => {
                onReset();
                setConfirmOpen(false);
              }}
            >
              Set to Auto
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function UnscheduledList({
  unscheduled,
}: {
  unscheduled: ReturnType<typeof buildTermBlocks>["unscheduled"];
}) {
  if (unscheduled.length === 0) {
    return null;
  }

  return (
    <section>
      <h2 className="text-sm font-medium">Not on the grid</h2>
      <ul className="mt-1 text-sm text-muted-foreground">
        {unscheduled.map((section) => (
          <li key={section.key}>
            {section.courseCode} {section.sectionName}: {section.reason}
          </li>
        ))}
      </ul>
    </section>
  );
}

function SlotPickerDialog({
  slotPicker,
  course,
  chosen,
  target,
  planSelectedSections,
  onChoose,
  onOpenChange,
}: {
  slotPicker: SlotPickerState | null;
  course: Course | null;
  chosen: Record<string, string | null>;
  target: AltTarget | null;
  planSelectedSections: readonly PlanSelectedSection[];
  onChoose: (sectionName: string) => void;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={slotPicker !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Which section?</DialogTitle>
          <DialogDescription>
            Multiple sections share this time slot. Pick one to switch the whole section.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {slotPicker?.options.map((section) => {
            const walk = slotPicker.walkByName.get(section.name) ?? null;
            const impactNote =
              course && target
                ? describeLinkageImpact(
                    course,
                    target.courseKey,
                    chosen,
                    target.teachMethod,
                    section,
                    planSelectedSections,
                  )
                : null;

            return (
              <button
                key={section.name}
                type="button"
                className="w-full rounded-md border bg-background p-3 text-left transition-colors hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                onClick={() => onChoose(section.name)}
              >
                <span className="flex flex-wrap items-start justify-between gap-3">
                  <span className="min-w-0 space-y-1">
                    <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                      {section.name}
                      {isSectionWaitlisted(section) && (
                        <Badge variant="outline" className="px-1 py-0 text-[10px] font-normal text-amber-700 dark:text-amber-400">
                          WL
                        </Badge>
                      )}
                    </span>
                    {sectionTopic(section) && (
                      <span className="block text-xs">{sectionTopic(section)}</span>
                    )}
                    <span className="block text-xs text-muted-foreground">
                      {formatInstructors(section)}
                    </span>
                    {impactNote && (
                      <span className="block text-xs text-destructive">
                        {impactNote}
                      </span>
                    )}
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1 text-xs">
                    <span className="text-muted-foreground">
                      {section.currentEnrolment}/{section.maxEnrolment}
                    </span>
                    {walk && (
                      <span
                        className={cn(
                          "flex items-center gap-1 rounded-full border border-white/20 bg-neutral-900/95 px-1.5 py-0.5 text-[10px] font-semibold leading-none tabular-nums shadow-sm dark:border-white/15 dark:bg-neutral-950/95",
                          walkConnectorTone(walk.minutes),
                        )}
                      >
                        <Footprints className="size-3 shrink-0" aria-hidden="true" />
                        <span>
                          ~{walk.minutes} min from {walk.fromCode}
                        </span>
                      </span>
                    )}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Undo/redo controls for the grid. They carry the feature on touch devices,
 * where the hotkeys are unreachable, and show the shortcut everywhere else.
 */
function UndoRedoButtons({
  previewing,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: {
  previewing: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
}) {
  const undoShortcut = useHotkeyLabel("Mod+Z");
  const redoShortcut = useHotkeyLabel("Mod+Shift+Z");
  // While a preview is up, undo takes the preview back rather than stepping
  // the plan's history, and redo stays out of the way until it is resolved.
  const undoLabel = previewing ? "Discard preview" : "Undo section change";

  return (
    <div className="flex items-center">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={!previewing && !canUndo}
            onClick={onUndo}
          >
            <Undo2 />
            <span className="sr-only">{undoLabel}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent>{withShortcut(undoLabel, undoShortcut)}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={previewing || !canRedo}
            onClick={onRedo}
          >
            <Redo2 />
            <span className="sr-only">Redo section change</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {withShortcut("Redo section change", redoShortcut)}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}

function withShortcut(label: string, shortcut: string | null): string {
  return shortcut ? `${label} · ${shortcut}` : label;
}

function GridActionLegend() {
  const coarse = useCoarsePointer();

  return (
    <p className="text-xs text-muted-foreground">
      {coarse
        ? "Tap a class for details. Press and hold to switch sections."
        : "Click a class for details. Right-click to switch sections."}
    </p>
  );
}

/**
 * A hotkey's platform-specific label, resolved after mount: formatForDisplay
 * reads the platform, so rendering it during SSR would mismatch on hydration.
 */
function useHotkeyLabel(hotkey: RegisterableHotkey): string | null {
  const [label, setLabel] = React.useState<string | null>(null);

  React.useEffect(() => {
    setLabel(formatForDisplay(hotkey));
  }, [hotkey]);

  return label;
}

function useCoarsePointer(): boolean {
  const [coarse, setCoarse] = React.useState(false);

  React.useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) {
      return;
    }

    const query = window.matchMedia("(pointer: coarse)");
    const update = () => setCoarse(query.matches);

    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  return coarse;
}

function describeLinkageImpact(
  course: Course,
  courseKey: string,
  chosen: Record<string, string | null>,
  teachMethod: TeachMethod,
  candidate: Section,
  planSelectedSections: readonly PlanSelectedSection[],
): string | null {
  const impact = linkageImpact(
    course,
    courseKey,
    chosen,
    teachMethod,
    candidate,
    planSelectedSections,
  );

  const notes = impact.clears.map((method) => {
    const pick = impact.autoPicks.find((entry) => entry.teachMethod === method);
    return pick ? `switches ${method} to ${pick.sectionName}` : `clears ${chosen[method] ?? method}`;
  });
  if (impact.conflict) {
    notes.push(`Conflicts with ${impact.conflict.courseCode} ${impact.conflict.section.name}`);
  }
  return notes.join(" · ") || null;
}

function formatInstructors(section: Section): string {
  const names = section.instructors
    .map((instructor) => `${instructor.firstName} ${instructor.lastName}`.trim())
    .filter(Boolean);

  return names.length > 0 ? names.join(", ") : "Instructor TBA";
}

function compareWalkOptions(
  left: Section,
  right: Section,
  walkByName: Map<string, WalkFromPreviousBlock | null>,
): number {
  const leftWalk = walkByName.get(left.name) ?? null;
  const rightWalk = walkByName.get(right.name) ?? null;

  if (leftWalk && rightWalk) {
    return leftWalk.minutes - rightWalk.minutes || left.name.localeCompare(right.name);
  }

  if (leftWalk) {
    return -1;
  }

  if (rightWalk) {
    return 1;
  }

  return left.name.localeCompare(right.name);
}

function sortCandidates(
  candidates: readonly CandidateTimetable[],
  sort: GeneratorSortKey,
  term: Term,
): CandidateTimetable[] {
  if (sort === "score") return [...candidates];
  return [...candidates].sort((left, right) => {
    const conflictRank = compareConflicts(left, right);
    if (conflictRank) return conflictRank;
    switch (sort) {
      case "walking":
        return (
          left.extras.walkMinutesByTerm[term] - right.extras.walkMinutesByTerm[term] ||
          right.score - left.score
        );
      case "earliest-start":
        return (
          (left.extras.earliestStartByTerm[term] ?? Number.MAX_SAFE_INTEGER) -
            (right.extras.earliestStartByTerm[term] ?? Number.MAX_SAFE_INTEGER) ||
          right.score - left.score
        );
      case "days-on-campus":
        return (
          left.extras.daysOnCampus[term].length - right.extras.daysOnCampus[term].length ||
          right.score - left.score
        );
    }
  });
}

function buildingCodesFromCourseInputs(courses: readonly CourseInput[]): string[] {
  const codes = new Set<string>();

  for (const input of courses) {
    for (const section of input.course.sections) {
      for (const meeting of section.meetingTimes) {
        const code = meeting.building.buildingCode.trim();

        if (code) {
          codes.add(code);
        }
      }
    }
  }

  return [...codes];
}

function createRequestId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return Math.random().toString(36).slice(2, 10);
}

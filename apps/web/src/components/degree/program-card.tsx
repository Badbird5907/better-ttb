import type { DegreeProgram, ProgramProgress } from "@better-ttb/shared";
import { evaluateProgram } from "@better-ttb/shared";
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Info,
  Trash2,
} from "lucide-react";
import * as React from "react";

import {
  calendarLabel,
  CURRENT_CALENDAR,
  isEngineeringProgram,
  programCatalogKey,
  programEdition,
  programFaculty,
  programKey,
  programYear,
  type CalendarYear,
} from "@/lib/degree/calendar";
import { loadProgramCatalog } from "@/lib/degree/use-programs";
import { CalendarSelect, DegreeExplorerLink } from "./calendar-select";
import { useInProgressCourseCodes } from "@/lib/degree/in-progress";
import {
  engineeringCategory,
  engineeringCourseWeight,
  pendingInProgressCodes,
  projectProgramProgress,
  unionCreditWeights,
  type ProgramProjection,
} from "@/lib/degree/projection";
import type { RequisiteGraph } from "@/lib/requisites/graph";
import { sanitizeHtml } from "@/lib/sanitize";
import { cn } from "@/lib/utils";
import { usePassedCourses } from "@/lib/use-passed-courses";
import { NO_OVERRIDES, useDegreePlanStore } from "@/stores/degree";
import { FACULTY_LABELS } from "@/stores/term";
import { creditWeightsFromCompleted, useCreditWeights } from "@/components/completed-courses/utils";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { formatCredits, ProgramTypeBadge, ProgressBar } from "./program-meta";
import { ReqProvider } from "./req-view";
import { RequirementList } from "./requirement-list";

const CONFIRM_REMOVE_TIMEOUT_MS = 4000;

const RAW_HTML_CLASSES =
  "text-sm leading-6 text-muted-foreground [&_a]:text-primary [&_li]:ml-4 [&_ol]:list-decimal [&_ul]:list-disc";

/** DOM id used by the summary strip's jump-to chips. */
export function programCardDomId(programId: string): string {
  return `degree-program-${programId.replace(/[^A-Za-z0-9_-]/g, "-")}`;
}

/** Resolve course weights once for both completed and pinned courses. */
function useProgramInputs(program: DegreeProgram, graph: RequisiteGraph | null) {
  const completed = usePassedCourses();
  const published = useCreditWeights();
  const overrides = useDegreePlanStore(
    (state) => state.manualOverrides[program.id] ?? NO_OVERRIDES,
  );

  const overrideSet = React.useMemo(() => new Set(overrides), [overrides]);

  const weightFor = React.useMemo(
    () => isEngineeringProgram(program.id)
      ? engineeringCourseWeight(program, graph)
      : (code: string) => published?.get(code) ?? null,
    [program, graph, published],
  );
  // Stored numbers are grades. Only pass credit weights to the evaluator.
  const creditWeights = React.useMemo(
    () => creditWeightsFromCompleted(completed, weightFor),
    [completed, weightFor],
  );

  return { creditWeights, overrideSet, weightFor };
}

/** Completed progress for the summary strip, without evaluating the timetable. */
export function useProgramProgress(
  program: DegreeProgram,
  graph: RequisiteGraph | null = null,
) {
  const { creditWeights, overrideSet } = useProgramInputs(program, graph);

  return React.useMemo(
    () => evaluateProgram(program, creditWeights, overrideSet, { engineeringCategory: engineeringCategory(graph) }),
    [program, creditWeights, overrideSet, graph],
  );
}

export interface ProgramEvaluation {
  /** Nested requirements must use the same weights as their parent clauses. */
  creditWeights: Readonly<Record<string, number | null>>;
  /** Completed courses only — what drives the per-clause checklist. */
  progress: ProgramProgress;
  /** Same, widened with the active timetable's pinned courses. */
  projection: ProgramProjection;
}

/**
 * Progress plus the projection that includes the active timetable's pinned
 * courses. The projection is a second real evaluation over the widened weight
 * map rather than an estimate, so a pinned course no clause can use adds
 * nothing — and it is skipped entirely when nothing is pinned.
 */
export function useProgramEvaluation(
  program: DegreeProgram,
  graph: RequisiteGraph | null = null,
): ProgramEvaluation {
  const { creditWeights, overrideSet, weightFor } = useProgramInputs(program, graph);
  const inProgress = useInProgressCourseCodes();

  return React.useMemo(() => {
    const options = { engineeringCategory: engineeringCategory(graph) };
    const progress = evaluateProgram(program, creditWeights, overrideSet, {
      ...options,
      includeAssignments: true,
    });
    const pending = pendingInProgressCodes(creditWeights, inProgress);

    const projected = pending.length === 0
      ? null
      : evaluateProgram(
          program,
          unionCreditWeights(creditWeights, pending, weightFor),
          overrideSet,
          options,
        );

    return {
      creditWeights,
      progress,
      projection: projectProgramProgress(progress, projected),
    };
  }, [program, creditWeights, overrideSet, inProgress, weightFor, graph]);
}

function ProgramCalendar({ program }: { program: DegreeProgram }) {
  const setYear = useDegreePlanStore((state) => state.setProgramYear);
  const [pending, setPending] = React.useState<CalendarYear | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const year = programYear(program.id);

  const change = async (next: CalendarYear) => {
    setPending(next);
    setError(null);
    try {
      const catalog = await loadProgramCatalog(next);
      const edition = programEdition(program, next, catalog.programs);
      if (edition) {
        setYear(program.id, next, edition.id);
      } else {
        setError(`No entry for ${program.code ?? program.name} in ${calendarLabel(next)}. Your calendar is unchanged.`);
      }
    } catch {
      setError(`Couldn’t load ${calendarLabel(next)}. Select it again to retry.`);
    } finally {
      setPending(null);
    }
  };

  return (
    <>
      <CalendarSelect year={pending ?? year} name={program.name} disabled={!!pending} onChange={change} />
      {pending && <span role="status">Loading…</span>}
      <span className="basis-full text-xs text-muted-foreground">
        Use the calendar from when you first enrolled in this program. Check <DegreeExplorerLink />.
      </span>
      {error && <span role="alert" className="basis-full text-destructive">{error}</span>}
    </>
  );
}

export function ProgramCard({
  program,
  defaultExpanded,
  graph,
  onOpenCourse,
}: {
  program: DegreeProgram;
  defaultExpanded: boolean;
  graph: RequisiteGraph | null;
  onOpenCourse: (code: string) => void;
}): React.ReactElement {
  const removeProgram = useDegreePlanStore((state) => state.removeProgram);
  const toggleOverride = useDegreePlanStore((state) => state.toggleOverride);
  const clearOverrides = useDegreePlanStore((state) => state.clearOverrides);

  const { creditWeights, progress, projection } = useProgramEvaluation(program, graph);
  const engineering = isEngineeringProgram(program.id);
  const edition = programCatalogKey(program.id);
  const calendar = edition === "engineering" || edition === "utm" || edition === "utsc" ? edition : "artsci";
  const completion = program.completion;

  const [expanded, setExpanded] = React.useState(defaultExpanded);
  const [showEnrolment, setShowEnrolment] = React.useState(false);
  // Open the source alongside the manual checklist if no rule was evaluable.
  const [showRaw, setShowRaw] = React.useState(
    completion?.confidence === "none",
  );
  const [confirmingRemove, setConfirmingRemove] = React.useState(false);

  React.useEffect(() => {
    if (!confirmingRemove) {
      return;
    }

    const timeout = window.setTimeout(
      () => setConfirmingRemove(false),
      CONFIRM_REMOVE_TIMEOUT_MS,
    );

    return () => window.clearTimeout(timeout);
  }, [confirmingRemove]);

  const handleToggleOverride = React.useCallback(
    (clauseKey: string) => toggleOverride(program.id, clauseKey),
    [program.id, toggleOverride],
  );

  // A saved check may belong to a previous version of the curriculum.
  const confirmation = progress.creditConfirmation;
  const overrideCount = Object.values(progress.clauses).filter((row) => row.manual).length +
    (confirmation?.confirmed ? 1 : 0);

  return (
    <article
      id={programCardDomId(program.id)}
      className="scroll-mt-4 rounded-lg border bg-card text-card-foreground shadow-sm"
    >
      <header className="space-y-2 p-3">
        <div className="flex items-start gap-2">
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={`${program.name} requirements`}
            onClick={() => setExpanded((current) => !current)}
            className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {expanded ? (
              <ChevronDown className="size-4" />
            ) : (
              <ChevronRight className="size-4" />
            )}
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <button
                type="button"
                onClick={() => setExpanded((current) => !current)}
                className="min-w-0 text-left text-sm font-semibold hover:underline"
              >
                {program.name}
              </button>
              <ProgramTypeBadge type={program.type} />
              {program.degree !== null && (
                <span className="text-[11px] text-muted-foreground capitalize">
                  {program.degree}
                </span>
              )}
            </div>

            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
              <a
                href={program.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono hover:text-foreground hover:underline"
              >
                {program.code ?? (calendar === "artsci" && "calendar")}
                {calendar !== "artsci" && (
                  <span className="font-sans">
                    {calendarLabel(CURRENT_CALENDAR)} {FACULTY_LABELS[programFaculty(program.id)]} calendar
                  </span>
                )}
                <ExternalLink className="size-3" />
              </a>
              {program.sections.length > 0 && (
                <span className="truncate">{program.sections.join(" · ")}</span>
              )}
            </div>
          </div>

          {confirmingRemove ? (
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                variant="destructive"
                size="xs"
                onClick={() => removeProgram(program.id)}
              >
                Remove
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setConfirmingRemove(false)}
              >
                Cancel
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove ${program.name}`}
              className="shrink-0 text-muted-foreground hover:text-destructive"
              onClick={() => setConfirmingRemove(true)}
            >
              <Trash2 className="size-3.5" />
            </Button>
          )}
        </div>

        {calendar === "artsci" && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <ProgramCalendar key={program.id} program={program} />
          </div>
        )}

        {engineering ? (
          <div className="flex flex-wrap items-baseline gap-x-2 text-xs tabular-nums">
            {progress.totalClauses > 0 ? (
              <span>
                {progress.metClauses}/{progress.totalClauses}{" "}
                {progress.totalClauses === 1 ? "requirement" : "requirements"} checked
              </span>
            ) : (
              <span>Review requirements in the Engineering calendar.</span>
            )}
            {projection.inProgressCredits > 0 && (
              <span className="text-sky-700 dark:text-sky-300">
                +{formatCredits(projection.inProgressCredits)} cr in progress
              </span>
            )}
          </div>
        ) : (
          <ProgramProgressSummary
            earnedCredits={projection.earnedCredits}
            totalCredits={projection.totalCredits}
            percent={projection.percent}
            inProgressCredits={projection.inProgressCredits}
            projectedPercent={projection.projectedPercent}
            metClauses={progress.metClauses}
            totalClauses={progress.totalClauses}
            // Manual progress remains visible even without an automatic match.
            parsed={completion?.confidence !== "none" || progress.metClauses > 0}
          />
        )}
      </header>

      {expanded && (
        <div className="space-y-3 border-t p-3">
          {/\.pdf#/.test(program.url) && (
            <p className="text-xs text-muted-foreground">
              Requirements extracted from the{" "}
              <a href={program.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                {calendarLabel(programYear(program.id))} calendar PDF
              </a>. Check the original for exceptions and formatting.
            </p>
          )}
          {program.enrolmentRawHtml !== null && (
            <Disclosure
              label="Enrolment requirements"
              open={showEnrolment}
              onToggle={() => setShowEnrolment((current) => !current)}
            >
              <div
                className={RAW_HTML_CLASSES}
                dangerouslySetInnerHTML={{
                  __html: sanitizeHtml(program.enrolmentRawHtml, calendar),
                }}
              />
            </Disclosure>
          )}

          {completion === null ? (
            <p className="text-sm text-muted-foreground">
              {engineering
                ? "The checklist is unavailable for this program."
                : programKey(program.id) === "biological-physics-specialist"
                  ? "Add your Biological Physics stream to see its requirements. Choose Biochemistry, Physiology, Advanced Physics or Immunology."
                  : "The calendar lists no completion requirements for this program."}
            </p>
          ) : (
            <>
              {engineering ? (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  For planning only. Check electives, substitutions and other rules in
                  the Engineering calendar before marking them done.
                </p>
              ) : completion.confidence !== "full" && (
                <p className="flex items-start gap-1.5 rounded-md border border-dashed border-border bg-muted/30 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                  <Info className="mt-px size-3.5 shrink-0" />
                  <span>
                    {completion.confidence === "none"
                      ? "We couldn't read these requirements. Check the calendar text below."
                      : "We couldn't read some requirements. Check the original text, then mark them done yourself."}
                  </span>
                </p>
              )}

              {(engineering || progress.totalClauses > 0) && (
                <ReqProvider
                  graph={graph}
                  onOpenCourse={onOpenCourse}
                  assignments={progress.assignments}
                  creditWeights={creditWeights}
                >
                  <RequirementList
                    key={program.id}
                    programId={program.id}
                    completion={completion}
                    progress={progress}
                    onToggleOverride={handleToggleOverride}
                  />
                </ReqProvider>
              )}

              {confirmation && progress.totalCredits !== null && (
                <label className="flex items-start gap-2 rounded-md border p-2.5 text-xs leading-relaxed">
                  <input
                    type="checkbox"
                    className="mt-1 shrink-0 accent-primary"
                    checked={confirmation.confirmed}
                    onChange={() => handleToggleOverride(confirmation.overrideKey)}
                  />
                  <span>
                    I verified all {formatCredits(progress.totalCredits)} credits against the calendar.
                    <span className="block text-muted-foreground">
                      The checklist accounts for {formatCredits(confirmation.counted)} {confirmation.counted === 1 ? "credit" : "credits"}.
                      This confirmation applies only to this program.
                    </span>
                  </span>
                </label>
              )}

              <Separator />

              <div className="flex flex-wrap items-center gap-2">
                {engineering ? (
                  // The inline sanitizer strips the calendar's table structure.
                  <a
                    href={program.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
                  >
                    View original requirements
                    <ExternalLink className="size-3" />
                  </a>
                ) : (
                  <button
                    type="button"
                    aria-expanded={showRaw}
                    onClick={() => setShowRaw((current) => !current)}
                    className="text-[11px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
                  >
                    {showRaw ? "Hide original text" : "Show original text"}
                  </button>
                )}
                {overrideCount > 0 && (
                  <button
                    type="button"
                    onClick={() => clearOverrides(program.id)}
                    className="text-[11px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
                  >
                    Clear {overrideCount} manual{" "}
                    {overrideCount === 1 ? "check" : "checks"}
                  </button>
                )}
              </div>

              {!engineering && showRaw && (
                <div
                  className={cn(
                    RAW_HTML_CLASSES,
                    "rounded-md border bg-muted/30 p-3",
                  )}
                  dangerouslySetInnerHTML={{
                    __html: sanitizeHtml(completion.rawHtml, calendar),
                  }}
                />
              )}
            </>
          )}
        </div>
      )}
    </article>
  );
}

export function ProgramProgressSummary({
  earnedCredits,
  totalCredits,
  percent,
  inProgressCredits = 0,
  projectedPercent,
  metClauses,
  totalClauses,
  parsed = true,
}: {
  earnedCredits: number;
  totalCredits: number | null;
  percent: number | null;
  /** Extra credits the active timetable's pinned courses would contribute. */
  inProgressCredits?: number;
  projectedPercent?: number | null | undefined;
  metClauses: number;
  totalClauses: number;
  /** False when no requirement could be parsed: report nothing rather than 0. */
  parsed?: boolean;
}): React.ReactElement {
  if (!parsed) {
    return (
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs">
        <span className="tabular-nums">
          {totalCredits === null ? (
            <span className="text-muted-foreground">Credits not stated</span>
          ) : (
            <>
              <span className="font-semibold">
                {formatCredits(totalCredits)}
              </span>
              <span className="text-muted-foreground"> credits</span>
            </>
          )}
        </span>
        <span className="text-muted-foreground">
          Not checked automatically
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs">
        <span className="tabular-nums">
          <span className="font-semibold">{formatCredits(earnedCredits)}</span>
          <span className="text-muted-foreground">
            {totalCredits === null ? " credits counted" : " done"}
          </span>
          {inProgressCredits > 0 && (
            <span className="text-sky-700 dark:text-sky-300">
              {` · +${formatCredits(inProgressCredits)} in progress`}
            </span>
          )}
          {totalCredits !== null && (
            <span className="text-muted-foreground">
              {` / ${formatCredits(totalCredits)} credits`}
            </span>
          )}
        </span>
        <span className="text-muted-foreground tabular-nums">
          {totalClauses === 0
            ? "Progress unavailable"
            : `${metClauses}/${totalClauses} requirements met`}
        </span>
      </div>
      <ProgressBar percent={percent} projectedPercent={projectedPercent} />
    </div>
  );
}

function Disclosure({
  label,
  open,
  onToggle,
  children,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="rounded-md border bg-muted/20">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        {open ? (
          <ChevronDown className="size-3.5" />
        ) : (
          <ChevronRight className="size-3.5" />
        )}
        {label}
      </button>
      {open && <div className="px-2.5 pt-0 pb-2.5">{children}</div>}
    </div>
  );
}

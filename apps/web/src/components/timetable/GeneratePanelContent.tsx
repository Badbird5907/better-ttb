import type {
  CandidateTimetable,
  GenerationResult,
  RuleConfig,
} from "@better-ttb/generator";
import type { Course } from "@better-ttb/shared";
import {
  Check,
  ChevronDown,
  GitBranch,
  Paintbrush,
  Wand2,
  X,
} from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { WeekGrid } from "@/components/timetable/WeekGrid";
import type { BlockedWindow } from "@/components/timetable/WeekGrid";
import {
  describeCandidate,
  scoreTone,
  type ScoreTone,
} from "@/lib/candidate-metrics";
import {
  buildTermBlocks,
  courseKey,
  selectedSectionsFromCandidate,
  type Term,
} from "@/lib/timetable";
import { unavoidableOverlapNote } from "@/lib/schedule-fit";
import { TERM_LABELS } from "@/lib/term";
import { cn } from "@/lib/utils";
import type { GeneratorSortKey, Plan } from "@/stores/plan";

export interface GeneratePanelContentProps {
  /** The active plan and its courses, narrowed to `term`. */
  activePlan: Plan;
  courses: Course[];
  term: Term;
  blockedWindows: BlockedWindow[];
  blockoutMode: boolean;
  workerState: "idle" | "running" | "done" | "error";
  workerError: string | null;
  result: GenerationResult | null;
  sort: GeneratorSortKey;
  sortedCandidates: CandidateTimetable[];
  previewKey: string | null;
  /** Says which sections will stay fixed (kept in the route to reuse plan helpers). */
  renderLockedChoices: () => React.ReactNode;
  /** The interactive rule editor (kept in the route to reuse its many controls). */
  renderRuleEditor: () => React.ReactNode;
  onRun: () => void;
  onToggleBlockout: () => void;
  onPreviewCandidate: (candidate: CandidateTimetable) => void;
  onApplyPreview: () => void;
  onDiscardPreview: () => void;
  /** Saves an option as a variation and returns its name. */
  onSaveVariation: (candidate: CandidateTimetable) => string | null;
  onSortChange: (sort: GeneratorSortKey) => void;
}

export function candidateKey(candidate: CandidateTimetable): string {
  return candidate.selections
    .map((selection) => `${selection.courseCode}:${selection.teachMethod}:${selection.sectionName}`)
    .join("|");
}

/**
 * The scrollable body of the Generate panel. Rendered once and shared between the
 * desktop sidebar and the mobile drawer so behavior stays identical.
 */
export function GeneratePanelBody({
  activePlan,
  courses,
  term,
  blockedWindows,
  blockoutMode,
  workerState,
  workerError,
  result,
  sort,
  sortedCandidates,
  previewKey,
  renderLockedChoices,
  renderRuleEditor,
  onRun,
  onToggleBlockout,
  onPreviewCandidate,
  onApplyPreview,
  onDiscardPreview,
  onSaveVariation,
  onSortChange,
}: GeneratePanelContentProps) {
  return (
    <div className="space-y-8 p-4">
      <section className="space-y-3">
        <Button
          type="button"
          className="w-full"
          onClick={onRun}
          disabled={workerState === "running" || courses.length === 0}
        >
          <Wand2 />
          {workerState === "running"
            ? "Generating…"
            : `Generate ${TERM_LABELS[term].toLowerCase()} timetable`}
        </Button>
        {renderLockedChoices()}
        {workerError && <p className="text-sm text-destructive">{workerError}</p>}
        {result?.infeasible && (
          <div role="status" className="rounded-md bg-destructive/10 p-3 text-sm">
            <p className="font-medium">No timetable fits</p>
            <p className="mt-1 text-muted-foreground">{result.infeasible.reason}</p>
            {result.infeasible.conflictingCourses && (
              <p className="mt-1 text-muted-foreground">
                Check {result.infeasible.conflictingCourses.join(", ")}.
              </p>
            )}
          </div>
        )}
      </section>

      {result && result.candidates.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3
              className="text-sm font-medium"
              title={`${result.stats.enumerated.toLocaleString()} combinations checked${result.stats.exhaustive ? "" : ", stopped at the limit"}`}
            >
              {result.candidates.length === 1
                ? "1 option"
                : `${result.candidates.length} options`}
            </h3>
            <Select value={sort} onValueChange={(value) => onSortChange(value as GeneratorSortKey)}>
              <SelectTrigger size="sm" className="w-[150px]" aria-label="Sort options">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="score">Best score</SelectItem>
                <SelectItem value="walking">Least walking</SelectItem>
                <SelectItem value="earliest-start">Earliest start</SelectItem>
                <SelectItem value="days-on-campus">Fewest days</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {result.unavoidableOverlaps && (
            <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
              {unavoidableOverlapNote(result.unavoidableOverlaps)}
            </p>
          )}
          <CandidateList
            plan={activePlan}
            courses={courses}
            term={term}
            candidates={sortedCandidates}
            previewKey={previewKey}
            onPreviewCandidate={onPreviewCandidate}
            onApplyPreview={onApplyPreview}
            onDiscardPreview={onDiscardPreview}
            onSaveVariation={onSaveVariation}
          />
        </section>
      )}

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">Rules</h3>
          <Button
            type="button"
            variant={blockoutMode ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={blockoutMode}
            onClick={onToggleBlockout}
          >
            <Paintbrush />
            {blockoutMode ? "Done blocking" : "Block out times"}
          </Button>
        </div>
        {blockoutMode && (
          <p className="text-xs text-muted-foreground">
            Click or drag on the grid to block out times. {blockedWindows.length} blocked so far.
          </p>
        )}
        {renderRuleEditor()}
      </section>
    </div>
  );
}

const SCORE_TONE_CLASS: Record<ScoreTone, string> = {
  good: "text-emerald-700 dark:text-emerald-400",
  warn: "text-amber-700 dark:text-amber-400",
  muted: "text-muted-foreground",
};

/** Keeps the rules within reach below the options. */
const INITIAL_OPTIONS = 3;

function CandidateList({
  plan,
  courses,
  term,
  candidates,
  previewKey,
  onPreviewCandidate,
  onApplyPreview,
  onDiscardPreview,
  onSaveVariation,
}: {
  plan: Plan;
  courses: Course[];
  term: Term;
  candidates: CandidateTimetable[];
  previewKey: string | null;
  onPreviewCandidate: (candidate: CandidateTimetable) => void;
  onApplyPreview: () => void;
  onDiscardPreview: () => void;
  onSaveVariation: (candidate: CandidateTimetable) => string | null;
}) {
  const [showAll, setShowAll] = React.useState(false);
  const coursesByKey = React.useMemo(
    () => new Map(courses.map((course) => [courseKey(course), course])),
    [courses],
  );
  const visible = showAll ? candidates : candidates.slice(0, INITIAL_OPTIONS);

  return (
    <div className="flex flex-col gap-3">
      {visible.map((candidate, index) => (
        <CandidateCard
          key={candidateKey(candidate)}
          plan={plan}
          coursesByKey={coursesByKey}
          term={term}
          candidate={candidate}
          index={index}
          selected={previewKey === candidateKey(candidate)}
          onPreview={() => onPreviewCandidate(candidate)}
          onApply={onApplyPreview}
          onDiscard={onDiscardPreview}
          onSaveVariation={() => onSaveVariation(candidate)}
        />
      ))}
      {visible.length < candidates.length && (
        <Button type="button" variant="ghost" size="sm" onClick={() => setShowAll(true)}>
          Show {candidates.length - visible.length} more
        </Button>
      )}
    </div>
  );
}

function CandidateCard({
  plan,
  coursesByKey,
  term,
  candidate,
  index,
  selected,
  onPreview,
  onApply,
  onDiscard,
  onSaveVariation,
}: {
  plan: Plan;
  coursesByKey: Map<string, Course>;
  term: Term;
  candidate: CandidateTimetable;
  index: number;
  selected: boolean;
  onPreview: () => void;
  onApply: () => void;
  onDiscard: () => void;
  onSaveVariation: () => string | null;
}) {
  const [savedAs, setSavedAs] = React.useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const { blocks } = React.useMemo(
    () =>
      buildTermBlocks(
        selectedSectionsFromCandidate(plan, coursesByKey, candidate),
        term,
        { preview: true },
      ),
    [candidate, coursesByKey, plan, term],
  );
  const facts = React.useMemo(
    () => describeCandidate(candidate, term, blocks),
    [blocks, candidate, term],
  );
  const tone = scoreTone(candidate.score);

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      className={cn(
        "w-full cursor-pointer rounded-md border p-3 text-left outline-none transition-colors hover:bg-muted/30 focus-visible:ring-[3px] focus-visible:ring-ring/50",
        selected && "border-foreground/60 bg-muted/30",
      )}
      onClick={onPreview}
      onKeyDown={(event) => {
        // The buttons inside the card handle their own keys.
        if (
          event.target === event.currentTarget &&
          (event.key === "Enter" || event.key === " ")
        ) {
          event.preventDefault();
          onPreview();
        }
      }}
    >
      <div className="mb-2 flex items-center justify-between gap-2 text-sm">
        <span className="font-medium">
          Option {index + 1}
          {selected && (
            <span className="font-normal text-muted-foreground"> · previewing</span>
          )}
        </span>
        <span className={cn("font-medium tabular-nums", SCORE_TONE_CLASS[tone])}>
          <span className="sr-only">Score </span>
          {Math.round(candidate.score)}
        </span>
      </div>

      <WeekGrid blocks={blocks} compact />
      {candidate.pairingAdvice?.map((advice) => (
        <p key={advice} className="mt-2 text-xs text-amber-700 dark:text-amber-400">
          {advice}
        </p>
      ))}
      {candidate.possibleConflicts?.map((pair) => (
        <p key={pair} className="mt-2 text-xs text-amber-700 dark:text-amber-400">
          {pair} may overlap. Check the dates.
        </p>
      ))}

      {facts.length > 0 && (
        <p className="mt-2 text-xs tabular-nums text-muted-foreground">
          {facts.join(" · ")}
        </p>
      )}

      {selected && (
        <div className="mt-2 flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            className="flex-1"
            onClick={(event) => {
              event.stopPropagation();
              onApply();
            }}
          >
            <Check />
            Apply
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="flex-1"
            onClick={(event) => {
              event.stopPropagation();
              onDiscard();
            }}
          >
            <X />
            Discard
          </Button>
        </div>
      )}
      {selected && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className={cn(
            "mt-1 w-full",
            savedAs && "text-muted-foreground hover:bg-transparent hover:text-muted-foreground",
          )}
          // Not `disabled`, which would drop keyboard focus and fade the message.
          aria-disabled={savedAs !== null}
          onClick={(event) => {
            event.stopPropagation();

            if (!savedAs) {
              setSavedAs(onSaveVariation());
            }
          }}
        >
          <GitBranch />
          <span aria-live="polite">
            {savedAs ? `Saved as ${savedAs}` : "Save as variation"}
          </span>
        </Button>
      )}

      <button
        type="button"
        className="mt-2 flex w-full items-center justify-between rounded-sm px-1 py-1 text-xs text-muted-foreground hover:text-foreground"
        onClick={(event) => {
          event.stopPropagation();
          setDetailsOpen((open) => !open);
        }}
        aria-expanded={detailsOpen}
      >
        <span>Rule breakdown</span>
        <ChevronDown
          className={cn("size-3.5 transition-transform", detailsOpen && "rotate-180")}
        />
      </button>
      {detailsOpen && (
        <ul className="mt-1 space-y-1 px-1 text-xs text-muted-foreground">
          {candidate.metrics.map((metric) => (
            <li key={metric.ruleId}>{metric.detail}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

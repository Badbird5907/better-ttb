import type { CandidateTimetable, GenerationResult } from "@better-ttb/generator";
import type { Course } from "@better-ttb/shared";
import { Paintbrush, Wand2 } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { BlockedWindow } from "@/components/timetable/WeekGrid";
import type { Term } from "@/lib/timetable";
import { unavoidableOverlapNote } from "@/lib/schedule-fit";
import { TERM_LABELS } from "@/lib/term";
import type { GeneratorSortKey, Plan } from "@/stores/plan";
import { candidateKey } from "./candidate-insights";
import { CandidateResults, PreviewActions, findPreviewedOption } from "./candidate-results";

export { candidateKey };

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
  /** Chooses which activities to generate, when the parent offers that. */
  activities?: React.ReactNode;
  onRun: () => void;
  /** Runs again allowing clashes. Offered only when nothing fits. */
  onRunFallback?: () => void;
  onToggleBlockout: () => void;
  onPreviewCandidate: (candidate: CandidateTimetable) => void;
  onApplyPreview: () => void;
  onDiscardPreview: () => void;
  /** Saves an option as a variation and returns its name. */
  onSaveVariation: (candidate: CandidateTimetable) => string | null;
  onSortChange: (sort: GeneratorSortKey) => void;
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
  activities,
  onRun,
  onRunFallback,
  onToggleBlockout,
  onPreviewCandidate,
  onApplyPreview,
  onDiscardPreview,
  onSaveVariation,
  onSortChange,
}: GeneratePanelContentProps) {
  const previewed = findPreviewedOption(sortedCandidates, previewKey);
  const count = result?.candidates.length ?? 0;
  const allClash =
    count > 0 && result!.candidates.every((candidate) => (candidate.conflicts?.length ?? 0) > 0);

  return (
    <>
      <p role="status" className="sr-only">
        {count > 0 && `${count === 1 ? "1 option" : `${count} options`} generated`}
      </p>
      <div className="space-y-6 px-4 py-3">
        {/* Results lead: any edit below clears them, which brings Generate back to the top. */}
        {result && count > 0 && (
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium">
                {count === 1 ? "1 option" : `${count} options`}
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
            {allClash && (
              <p className="text-xs text-muted-foreground">
                Every option here has a clash. Select one to see what clashes and how to fix it.
              </p>
            )}
            {!result.stats.exhaustive && (
              <p className="text-xs text-muted-foreground">
                The search stopped at its limit, so there may be better options. Pick a section or
                require a rule to narrow it.
              </p>
            )}
            {result.unavoidableOverlaps && (
              <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
                {unavoidableOverlapNote(result.unavoidableOverlaps)}
              </p>
            )}
            <CandidateResults
              plan={activePlan}
              courses={courses}
              term={term}
              candidates={sortedCandidates}
              previewKey={previewKey}
              onPreviewCandidate={onPreviewCandidate}
            />
          </section>
        )}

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
          {activities}
          {renderLockedChoices()}
          {workerError && (
            <p role="alert" className="text-sm text-destructive">
              {workerError}
            </p>
          )}
          {result && count === 0 && (
            <NothingFits result={result} onRunFallback={onRunFallback} />
          )}
        </section>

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
      {previewed && previewKey && (
        <PreviewActions
          number={previewed.index + 1}
          candidate={previewed.candidate}
          onApply={onApplyPreview}
          onDiscard={onDiscardPreview}
          onSaveVariation={onSaveVariation}
        />
      )}
    </>
  );
}

/** Running out of search budget proves nothing, so it must not read as impossible. */
function NothingFits({
  result: { infeasible, stats },
  onRunFallback,
}: {
  result: GenerationResult;
  onRunFallback: (() => void) | undefined;
}) {
  // With no sections to try, allowing clashes would not help.
  const canFallBack = onRunFallback && (!stats.exhaustive || stats.enumerated > 0);
  // The reason usually names the courses already.
  const courses = (infeasible?.conflictingCourses ?? []).filter(
    (code) => !infeasible?.reason.includes(code),
  );

  return (
    <div role="status" className="space-y-1 rounded-md bg-destructive/10 p-3 text-sm">
      <p className="font-medium">
        {stats.exhaustive ? "No timetable fits" : "The search stopped before finding a timetable"}
      </p>
      <p className="text-muted-foreground">
        {stats.exhaustive
          ? (infeasible?.reason ?? "Your courses, picked sections and required rules don't leave a combination that works.")
          : `One may still exist. The generator reached its limit after ${stats.enumerated.toLocaleString()} checks. Pick a section or two yourself, then generate again.`}
      </p>
      {courses.length > 0 && (
        <p className="text-muted-foreground">Start with {courses.join(" and ")}.</p>
      )}
      {canFallBack && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="mt-2 w-full"
          onClick={onRunFallback}
        >
          Show options with clashes
        </Button>
      )}
    </div>
  );
}

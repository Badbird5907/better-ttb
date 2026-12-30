import type { Course, DegreeProgram } from "@better-ttb/shared";
import { formatDay, isSectionFull, millisofdayToHHMM, type MeetingTime } from "@better-ttb/shared";
import { GitBranchPlus, Plus, Sparkles } from "lucide-react";
import * as React from "react";

import { WeekGrid } from "@/components/timetable/WeekGrid";
import { Button } from "@/components/ui/button";
import {
  explainPick,
  pickElectives,
  SKIP_LABELS,
  TERM_LOAD,
  type ElectivePick,
  type PickerInput,
  type PickerResult,
  type SkipReason,
} from "@/lib/degree/elective-picker";
import { allowAgain, finderElectives, rememberAdded } from "@/lib/degree/elective-prefs";
import { sectionTitle } from "@/lib/meeting-notes";
import { useEligibilityContext } from "@/lib/requisites/use-eligibility";
import { getRequisiteGraph } from "@/lib/requisites/use-graph";
import { TERM_LABELS } from "@/lib/term";
import {
  activeMeetingsForTerm,
  buildTermBlocks,
  courseKey,
  meetingRecurrenceLabel,
  selectedSectionsFromPlan,
  unscheduledReason,
  type PlanSelectedSection,
  type Term,
} from "@/lib/timetable";
import { useActivePlan, useCoursesByKey } from "@/lib/use-active-plan";
import { useCatalogStore } from "@/stores/catalog";
import { NO_OVERRIDES, useDegreePlanStore } from "@/stores/degree";
import { chooseSection, usePlanStore, type Plan, type SectionSelection } from "@/stores/plan";
import { useTermStore } from "@/stores/term";

export function sectionSelections(course: Course, sections: ElectivePick["sections"]): SectionSelection[] {
  return sections.map((section) => ({
    courseCode: course.code,
    sectionCode: course.sectionCode,
    teachMethod: section.teachMethod,
    sectionName: section.name,
  }));
}

export function withSections(plan: Plan, selections: readonly SectionSelection[]): Plan {
  return selections.reduce((next, { courseCode, sectionCode, teachMethod, sectionName }) =>
    sectionName ? chooseSection(next, courseCode, sectionCode, teachMethod, sectionName) : next, plan);
}

export function meetingLabel(meeting: MeetingTime) {
  const { start, end } = meeting;
  const recurrence = meetingRecurrenceLabel(meeting, true);
  const time = `${formatDay(start.day)} ${millisofdayToHHMM(start.millisofday)}–${millisofdayToHHMM(end.millisofday)}`;
  return recurrence ? `${time} (${recurrence})` : time;
}

export function SectionLines({ sections, term }: { sections: ElectivePick["sections"]; term: Term }) {
  return sections.map((section) => (
    <p key={section.name}>
      <span className="mr-2 font-medium">{sectionTitle(section)}</span>
      <span className="text-muted-foreground">
        {activeMeetingsForTerm(section, term).map(meetingLabel).join(" · ") || unscheduledReason(section, term)}
      </span>
      {isSectionFull(section) && <span className="ml-2">Full</span>}
    </p>
  ));
}

/** Everything a suggestion depends on. A new object means the old ones are stale. */
type Basis = Omit<PickerInput, "excluded" | "kept" | "count" | "graph">;

interface Suggestions extends PickerResult {
  basis: Basis;
  /** Swapped out in this review. */
  swapped: string[];
  message?: string;
}

const codesOf = (keys: readonly string[]) => keys.map((key) => key.split(":")[0]!);

export function ElectiveSuggestions({ programs, selected, onAdded }: {
  programs: readonly DegreeProgram[];
  selected: readonly PlanSelectedSection[];
  onAdded: (message: string) => void;
}) {
  const term = useTermStore((state) => state.term);
  const year = useTermStore((state) => state.engineeringYear);
  const setYear = useTermStore((state) => state.setEngineeringYear);
  const courses = useCatalogStore((state) => state.catalog?.courses);
  const overrides = useDegreePlanStore((state) => state.manualOverrides);
  const context = useEligibilityContext();
  const plan = useActivePlan();
  const coursesByKey = useCoursesByKey();
  const chooseMany = usePlanStore((state) => state.chooseMany);
  const createVariation = usePlanStore((state) => state.createVariation);
  const updatePlanPrefs = usePlanStore((state) => state.updatePlanPrefs);
  const [count, setCount] = React.useState("");
  const [stored, setStored] = React.useState<Suggestions | null>(null);
  const removed = finderElectives(plan).removed.filter((key) =>
    key.endsWith(":Y") || key.endsWith(term === "fall" ? ":F" : ":S"));

  const basis = React.useMemo<Basis>(() => ({
    term, year, context, selected,
    courses: courses ?? [],
    programs: programs.map((program) => ({ program, overrides: new Set(overrides[program.id] ?? NO_OVERRIDES) })),
  }), [term, year, context, selected, courses, programs, overrides]);
  // Never offer to add something worked out for a different plan or term.
  const current = stored?.basis === basis ? stored : null;

  function run(options: Partial<PickerInput> & { swapped?: string[] } = {}) {
    const { swapped = [], ...rest } = options;
    return pickElectives({
      ...basis,
      graph: getRequisiteGraph(basis.courses),
      excluded: new Set([...removed, ...swapped]),
      count: count ? Number(count) : null,
      ...rest,
    });
  }

  function suggest() {
    setStored({ ...run(), basis, swapped: [] });
  }

  function swap(pick: ElectivePick) {
    if (!current) return;
    const kept = current.picks.filter((other) => other !== pick);
    const swapped = [...current.swapped, pick.course.code];
    const next = run({ swapped, kept, count: current.picks.length });
    const other = next.picks[kept.length];
    setStored(other
      ? { ...next, basis, swapped, picks: current.picks.map((old) => old === pick ? other : next.picks.find(({ course }) => course === old.course)!) }
      : { ...current, message: `Nothing else fits in place of ${pick.course.code}.` });
  }

  function drop(pick: ElectivePick) {
    if (!current) return;
    const kept = current.picks.filter((other) => other !== pick);
    const swapped = [...current.swapped, pick.course.code];
    setStored({ ...run({ swapped, kept, count: kept.length }), basis, swapped });
  }

  const selections = (current?.picks ?? []).flatMap(({ course, sections }) => sectionSelections(course, sections));
  const keys = (current?.picks ?? []).map(({ course }) => courseKey(course));

  function add(asVariation: boolean) {
    const names = codesOf(keys).join(", ");
    if (asVariation) {
      const variation = createVariation(plan.id, { selections });
      if (!variation) return;
      updatePlanPrefs(variation.id, rememberAdded(keys));
      onAdded(`Added ${names} in ${variation.name}.`);
    } else {
      chooseMany(selections);
      updatePlanPrefs(plan.id, rememberAdded(keys));
      onAdded(`Added ${names}.`);
    }
  }

  const { blocks } = buildTermBlocks(selectedSectionsFromPlan(withSections(plan, selections), coursesByKey), term);
  const muted = new Set(blocks.filter((block) => !keys.includes(block.courseKey)).map((block) => block.sectionKey));

  return (
    <div className="space-y-4 p-4 sm:p-5">
      <p className="text-sm text-muted-foreground">
        Picks electives that your program still needs, that you’re eligible for, and that have open seats
        in {TERM_LABELS[term]}. Nothing is added until you say so.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-muted-foreground">
          Year of study
          <select
            className="mt-1 block h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground"
            value={year ?? ""}
            onChange={(event) => event.target.value && setYear(Number(event.target.value))}
          >
            {year === null && <option value="">Not set</option>}
            {[1, 2, 3, 4].map((value) => <option key={value} value={value}>Year {value}</option>)}
          </select>
        </label>
        <label className="text-xs text-muted-foreground">
          How many
          <select
            className="mt-1 block h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground"
            value={count}
            onChange={(event) => setCount(event.target.value)}
          >
            <option value="">What’s needed</option>
            {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <Button type="button" size="sm" disabled={!courses || !programs.length} onClick={suggest}>
          <Sparkles /> {current ? "Suggest again" : "Suggest electives"}
        </Button>
      </div>
      {!programs.length && (
        <p className="text-xs text-muted-foreground">
          Add your program in <a className="underline underline-offset-2" href="/degree">Degree</a> first.
        </p>
      )}
      {stored && !current && (
        <p role="status" className="text-xs text-amber-800 dark:text-amber-300">
          Your plan changed, so the earlier suggestions no longer apply.
        </p>
      )}
      {removed.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          You removed these, so they won’t be suggested:
          {removed.map((key) => (
            <Button
              key={key} type="button" variant="outline" size="xs"
              aria-label={`Allow ${key.split(":")[0]} again`}
              onClick={() => updatePlanPrefs(plan.id, allowAgain(key))}
            >
              {key.split(":")[0]} · Allow
            </Button>
          ))}
        </div>
      )}
      {current && (
        <>
          <p role="status" className="text-sm font-medium">
            {current.message ?? (current.picks.length
              ? `${current.picks.length} ${current.picks.length === 1 ? "suggestion" : "suggestions"} for ${TERM_LABELS[term]}`
              : current.swapped.length
              ? "No suggestions left."
              : !current.open.length
              ? "No open electives found for this term."
              : current.suggested === 0 && !count
              ? `Your plan already has ${TERM_LOAD} or more courses this term. Choose how many to get suggestions anyway.`
              : "Nothing fits right now. The reasons are below.")}
          </p>
          {current.picks.length > 0 && (
            <div className="grid gap-4 md:grid-cols-2">
              <ul aria-label="Suggested electives" className="divide-y rounded-md border">
                {current.picks.map((pick) => (
                  <li key={courseKey(pick.course)} className="space-y-1 p-3 text-xs">
                    <p className="text-sm">
                      <span className="font-semibold">{pick.course.code}</span> · {pick.course.name}
                    </p>
                    <p>
                      For {pick.programName}: {pick.requirement}{pick.hss && " (HSS)"}
                    </p>
                    <p className="text-muted-foreground">{explainPick(pick, term)}</p>
                    {pick.eligibility.reasons.map((reason) => <p key={reason} className="text-muted-foreground">{reason}</p>)}
                    {pick.alsoListed.length > 0 && (
                      <p className="text-muted-foreground">
                        {pick.alsoListed.join(" and ")} could use it too. Confirm whether it counts for both.
                      </p>
                    )}
                    <SectionLines sections={pick.sections} term={term} />
                    <div className="flex gap-1 pt-1">
                      <Button type="button" variant="outline" size="xs" aria-label={`Swap ${pick.course.code}`} onClick={() => swap(pick)}>
                        Swap
                      </Button>
                      <Button type="button" variant="ghost" size="xs" aria-label={`Leave out ${pick.course.code}`} onClick={() => drop(pick)}>
                        Leave out
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="min-w-0 space-y-3">
                <div inert><WeekGrid compact labelled blocks={blocks} mutedSectionKeys={muted} /></div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" onClick={() => add(false)}>
                    <Plus /> Add {current.picks.length === 1 ? "it" : `all ${current.picks.length}`} to my plan
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => add(true)}>
                    <GitBranchPlus /> Add as new variation
                  </Button>
                </div>
              </div>
            </div>
          )}
          {current.notes.map((note) => <p key={note} className="text-xs text-muted-foreground">{note}</p>)}
          {current.open.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer font-medium">Still open after these ({current.open.length})</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                {current.open.map(({ programName, requirement, courses: need }, i) => (
                  <li key={i}>{programName}: {requirement}{need > 1 && ` (${need} courses)`}</li>
                ))}
              </ul>
            </details>
          )}
          {Object.keys(current.skipped).length > 0 && (
            <details className="text-xs" open={!current.picks.length}>
              <summary className="cursor-pointer font-medium">Program courses not suggested, and why</summary>
              <dl className="mt-1 space-y-1 text-muted-foreground">
                {(Object.keys(SKIP_LABELS) as SkipReason[]).map((reason) => current.skipped[reason] && (
                  <div key={reason}>
                    <dt className="inline font-medium text-foreground">{SKIP_LABELS[reason]}: </dt>
                    <dd className="inline">{current.skipped[reason]!.join(", ")}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
          <p className="text-xs text-muted-foreground">
            Seats change quickly. Check ACORN, and confirm with your department that an elective counts.
          </p>
        </>
      )}
    </div>
  );
}

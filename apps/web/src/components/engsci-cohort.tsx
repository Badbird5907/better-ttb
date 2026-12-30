import {
  COHORT_LECTURES, cohortLectures, detectCohort, type CohortLecture,
} from "@/lib/engsci-cohort";
import { courseAppliesToTerm } from "@/lib/timetable";
import { useActivePlan, useCoursesByKey } from "@/lib/use-active-plan";
import { catalogSessionsMatchPlan } from "@/lib/use-catalog";
import { useCatalogStore } from "@/stores/catalog";
import { usePlanStore, type PinnedCourse } from "@/stores/plan";
import { useTermStore } from "@/stores/term";

export function CohortReview({ lectures, onChange }: {
  lectures: readonly PinnedCourse[];
  onChange?: (lecture: CohortLecture | null) => void;
}) {
  if (lectures.length < 2) return null;
  const match = detectCohort(lectures);
  const selected = lectures.filter((pin) => pin.chosen.LEC).length;
  const partial = selected > 0 && selected < lectures.length;
  const current = match === "mixed" ? "mixed" : partial ? "partial" : match ?? "";
  const matched = match && match !== "mixed" && `EngSci lectures match ${COHORT_LECTURES[match]} (${match}).`;
  const summary = match === "mixed"
    ? "Mixed EngSci lectures. Check your sections against ACORN."
    : partial
      ? `${matched ? `${matched} ` : ""}${selected} of ${lectures.length} selected. Auto may mix cohorts.`
      : matched || (selected ? "EngSci cohort not identified." : "EngSci lectures are on Auto and may mix cohorts.");

  if (!onChange) {
    return <p role="status" className="text-sm">{summary}</p>;
  }
  // The menu already names a full match, or Auto.
  const note = match === "mixed" || partial || (selected > 0 && !match) ? summary : "";

  return (
    <div className="grid gap-1">
      <label className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
        EngSci lectures
        <select
          aria-label="EngSci lecture cohort"
          className="h-9 rounded-md border border-input bg-background px-2 text-sm font-normal focus-visible:outline-2 focus-visible:outline-ring"
          value={current}
          onChange={(event) => {
            const value = event.target.value;
            if (!value) onChange(null);
            else if (Object.hasOwn(COHORT_LECTURES, value)) onChange(value as CohortLecture);
          }}
        >
          {current === "partial" && <option disabled value="partial">Some on Auto</option>}
          {current === "mixed" && <option disabled value="mixed">Mixed</option>}
          <option value="">Auto</option>
          {Object.entries(COHORT_LECTURES).map(([name, label]) =>
            <option key={name} value={name}>{label} · {name}</option>,
          )}
        </select>
      </label>
      <p role="status" className="text-xs text-amber-800 dark:text-amber-300">{note}</p>
      <p className="text-xs text-muted-foreground">Shared lectures, tutorials and labs stay the same.</p>
    </div>
  );
}

/** Recompute from the visible term's pins, including after imports, undo and section switches. */
export function EngSciCohort() {
  const plan = useActivePlan();
  const term = useTermStore((state) => state.term);
  const courses = useCoursesByKey();
  const catalog = useCatalogStore((state) => state.catalog);
  if (!catalog || !catalogSessionsMatchPlan(catalog.sessions.join(","), plan.sessions)) return null;
  const lectures = cohortLectures(
    plan.pinned.filter((pin) => courseAppliesToTerm(pin.sectionCode, term)), courses,
  );
  if (lectures.length < 2) return null;
  return (
    <div className="mx-4 mt-4 max-w-md rounded-md border p-3">
      <CohortReview
        lectures={lectures}
        onChange={(sectionName) => usePlanStore.getState().chooseMany(
          lectures.map(({ courseCode, sectionCode }) => ({
            courseCode, sectionCode, teachMethod: "LEC", sectionName,
          })),
        )}
      />
    </div>
  );
}

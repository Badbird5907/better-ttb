import { useMemo } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { BreadthCategory } from "@/lib/degree/breadth";
import {
  campusAssignmentKey,
  campusProgress,
  type UnsettledCourse,
} from "@/lib/degree/campus-credits";
import type { CreditCampus } from "@/lib/search";
import { usePassedCourses } from "@/lib/use-passed-courses";
import { useBreadthStore } from "@/stores/breadth";
import { useCatalogStore } from "@/stores/catalog";

export function CampusCredits({ faculty }: { faculty: CreditCampus }) {
  const courses = useCatalogStore(s => s.catalog?.courses);
  const completed = usePassedCourses();
  const assignments = useBreadthStore(s => s.assignments);
  const progress = useMemo(
    () => courses && campusProgress(faculty, courses, Object.keys(completed), assignments),
    [faculty, courses, completed, assignments],
  );
  // Wait for the timetable before deciding which courses need the calendar fallback.
  if (!progress) return null;

  const utm = faculty === "ERIN";
  return (
    <section className="space-y-3 rounded-lg border bg-card p-4">
      <h2 className="font-semibold">{utm ? "UTM distribution" : "UTSC breadth"}</h2>
      {progress.rows.map(({ label, credits, codes }) => (
        <div key={label} className="text-sm">
          <div className="flex items-baseline justify-between gap-2">
            <span>{label}</span>
            <span className="shrink-0 tabular-nums">{credits.toFixed(1)} / {progress.target.toFixed(1)} cr</span>
          </div>
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary" style={{ width: Math.min(100, credits / progress.target * 100) + "%" }} />
          </div>
          {!!codes.length && <p className="mt-1 text-xs text-muted-foreground">{codes.join(", ")}</p>}
        </div>
      ))}
      <p className="text-xs text-muted-foreground">
        Estimate based on completed courses, using the {utm ? "UTM" : "UTSC"} categories in the calendar and this year’s timetable.
        Check your degree rules in the{" "}
        <a className="underline" target="_blank" rel="noreferrer" href={utm ? "https://utm.calendar.utoronto.ca/" : "https://utsc.calendar.utoronto.ca/"}>academic calendar</a>.
      </p>
      {!!progress.unsettled.length && (
        <div className="border-t pt-3">
          <p className="text-xs text-muted-foreground">
            Check the category for each course against the calendar.
            {!!progress.unassigned.length && ` ${progress.unassigned.length} not counted yet.`}
          </p>
          <ul className="mt-2 space-y-1.5">
            {progress.unsettled.map(course => <CategoryChoice key={course.code} faculty={faculty} course={course} />)}
          </ul>
        </div>
      )}
      {!!progress.uncounted.length && (
        <p className="text-xs text-muted-foreground">No category: {progress.uncounted.join(", ")}</p>
      )}
    </section>
  );
}

function CategoryChoice({ faculty, course }: { faculty: CreditCampus; course: UnsettledCourse }) {
  const assign = useBreadthStore(s => s.assign);
  const { code, reason, options, assigned } = course;
  const campus = faculty === "ERIN" ? "UTM" : "UTSC";
  const reasons: Record<UnsettledCourse["reason"], string> = {
    several: "Listed in more than one category. Choose the one it counts toward.",
    offerings: "Offerings have different categories. Choose the one you took.",
    unlisted: `No ${campus} category listed.`,
    missing: course.calendarLabel
      ? `Using your saved choice. The current calendar lists ${course.calendarLabel}.`
      : "Missing from this year’s timetable.",
  };
  return (
    <li className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex-1 basis-32 text-xs">
        <span className="font-mono">{code}</span>
        <p className="text-muted-foreground">{reasons[reason]}</p>
      </div>
      <Select
        value={assigned?.toString() ?? ""}
        onValueChange={value => assign(campusAssignmentKey(faculty, code), Number(value) as BreadthCategory | 0)}
      >
        <SelectTrigger size="sm" aria-label={`${campus} category for ${code}`} className="w-56 min-w-0 text-xs">
          <SelectValue placeholder="Choose a category" />
        </SelectTrigger>
        <SelectContent position="popper" align="end">
          {options.map(({ category, label }) => (
            <SelectItem key={category} value={String(category)} className="text-xs">{label}</SelectItem>
          ))}
          <SelectItem value="0" className="text-xs">No category</SelectItem>
        </SelectContent>
      </Select>
    </li>
  );
}

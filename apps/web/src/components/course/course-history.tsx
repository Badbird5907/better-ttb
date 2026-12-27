import type { Course } from "@better-ttb/shared";
import { ArrowRight, Info } from "lucide-react";
import * as React from "react";

import { type CourseHistory, offeringKey, offeringLabel } from "@/lib/course-history";
import { Button } from "@/components/ui/button";
import { EnrolmentChart, formatCount, shortDate } from "./enrolment-chart";
import { useCourseData } from "./use-course-data";
import { WaitlistOutlook } from "./waitlist-outlook";

export function CourseHistoryPanel({ course }: { course: Course }) {
  const [choice, setChoice] = React.useState<{
    key: string;
    options: CourseHistory["offerings"];
  }>();
  const query = new URLSearchParams({ code: course.code, term: course.sectionCode });
  if (choice) query.set("offering", choice.key);
  const { result, retry } = useCourseData<CourseHistory | null>("/api/course-history?" + query);
  const data = result.status === "ready" ? result.value : null;

  const options = data?.offerings ?? choice?.options;

  return (
    <section aria-label="Enrolment history" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Enrolment history</h3>
        {options && (
          <select
            aria-label="History term"
            className="h-8 max-w-full rounded-md border border-input bg-background px-2 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            value={data ? offeringKey(data.selected) : choice?.key}
            onChange={(event) => setChoice({ key: event.target.value, options })}
          >
            {options.map((term) => (
              <option key={offeringKey(term)} value={offeringKey(term)}>
                {offeringLabel(term)}
              </option>
            ))}
          </select>
        )}
      </div>
      {result.status === "loading" ? (
        <div
          role="status"
          className="flex h-60 items-center justify-center rounded-md border text-sm text-muted-foreground"
        >
          Loading enrolment history…
        </div>
      ) : result.status === "error" ? (
        <div
          className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
          role="alert"
        >
          Couldn’t load enrolment history.
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            Retry
          </Button>
        </div>
      ) : data ? (
        <HistorySummary key={offeringKey(data.selected)} data={data} />
      ) : (
        <p className="text-sm text-muted-foreground">No recorded enrolment for this course yet.</p>
      )}
      <WaitlistOutlook course={course} />
    </section>
  );
}

function HistorySummary({ data }: { data: CourseHistory }) {
  const [full, setFull] = React.useState(false);
  const [explain, setExplain] = React.useState(false);
  const { estimate, points } = data;
  const visible = React.useMemo(
    () =>
      !estimate || full
        ? points
        : points.filter((point) => point.day >= estimate.start && point.day <= estimate.end),
    [estimate, full, points],
  );
  const percent =
    estimate && ((100 * (estimate.initial - estimate.final)) / estimate.initial).toFixed(1);
  return (
    <div className="space-y-4 rounded-md border p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 tabular-nums">
          <div>
            <button
              type="button"
              onClick={() => setExplain(!explain)}
              aria-expanded={explain}
              className="flex min-h-6 items-center gap-1 rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {estimate?.provisional ? "Est. drop so far" : "Est. drop rate"}
              <Info aria-hidden className="size-3.5" />
            </button>
            <p className="text-xl font-semibold tracking-tight">{estimate ? percent + "%" : "—"}</p>
          </div>
          {estimate ? (
            <div className="flex items-center gap-3 border-l pl-5">
              <div>
                <p className="flex h-6 items-center text-xs text-muted-foreground">
                  {shortDate(estimate.start)}
                </p>
                <p className="text-lg font-medium">{formatCount(estimate.initial)}</p>
              </div>
              <ArrowRight aria-label="to" className="mt-6 size-4 text-muted-foreground" />
              <div>
                <p className="flex h-6 items-center text-xs text-muted-foreground">
                  {shortDate(estimate.end)}
                </p>
                <p className="text-lg font-medium">{formatCount(estimate.final)}</p>
              </div>
            </div>
          ) : (
            <p className="max-w-60 text-xs text-muted-foreground">{data.unavailable}</p>
          )}
        </div>
        {estimate && points[0]?.day !== estimate.start && (
          <Button type="button" size="sm" variant="outline" onClick={() => setFull(!full)}>
            {full ? "Show drop period" : "Show all dates"}
          </Button>
        )}
      </div>
      {explain && (
        <p className="text-xs leading-5 text-muted-foreground">
          The drop rate is the percentage decrease in students enrolled from the end of registration
          to the late withdrawal deadline, or to the latest count for an ongoing term. New
          enrolments can offset withdrawals. Earlier{" "}
          <a
            href="https://github.com/ICPRplshelp/Enrollment-Data"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            archive counts
          </a>{" "}
          can include waitlisted students and are excluded from the estimate.
        </p>
      )}
      <EnrolmentChart key={String(full)} points={visible} />
    </div>
  );
}

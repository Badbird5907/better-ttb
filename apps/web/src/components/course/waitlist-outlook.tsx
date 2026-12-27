import type { Course, Section } from "@better-ttb/shared";
import { ChevronDown } from "lucide-react";
import * as React from "react";

import { daysToClose, waitlistComparison, winter, type DemandSample } from "@/lib/waitlist-outlook";
import { Button } from "@/components/ui/button";
import { useCourseData } from "./use-course-data";

const toronto = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Toronto" });
const dates = "https://csb.utoronto.ca/events/?mo=1&yr=2027";

export function WaitlistOutlook({ course }: { course: Course }) {
  const [open, setOpen] = React.useState(false);
  if (
    course.faculty?.code !== "ARTSC" ||
    course.cancelInd === "Y" ||
    course.sectionCode !== "S" ||
    !course.sessions.includes(winter.session)
  )
    return null;
  const today = toronto.format(new Date());
  if (today > winter.enrolmentEnd) return null;
  if (today > winter.waitlistEnd) {
    return (
      <p className="text-sm text-muted-foreground">
        Waitlists have closed. Check ACORN for open seats through January 24.
      </p>
    );
  }
  const sections = course.sections
    .filter(
      (s) =>
        s.teachMethod === course.primaryTeachMethod &&
        s.cancelInd !== "Y" &&
        s.waitlistInd === "Y" &&
        s.currentWaitlist > 0,
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!sections.length) return null;

  return (
    <div className="rounded-md border">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-3 py-3 text-left text-sm font-medium hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
      >
        Waitlist outlook
        <span className="text-xs font-normal text-muted-foreground">Winter 2027</span>
        <ChevronDown
          aria-hidden
          className={`ml-auto size-4 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div className="ph-no-capture space-y-3 px-3 pb-3">
          <p className="text-xs text-muted-foreground">
            Waitlists close <strong className="text-foreground">Jan 20</strong>. Check ACORN for
            open seats until the{" "}
            <a
              className="underline underline-offset-2"
              target="_blank"
              rel="noreferrer"
              href={dates}
            >
              Jan 24 enrolment deadline
            </a>
            .
          </p>
          {daysToClose(today) > 0 ? (
            <PositionCheck sections={sections} code={course.code} />
          ) : (
            <p className="text-sm">
              Waitlists close today. There’s too little time left for a daily comparison.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function PositionCheck({ sections, code }: { sections: Section[]; code: string }) {
  const [name, setName] = React.useState(sections[0]!.name);
  const [entry, setEntry] = React.useState({ name, value: "" });
  const section = sections.find((s) => s.name === name) ?? sections[0]!;
  const { result, retry } = useCourseData<DemandSample[]>(
    "/api/waitlist-history?code=" + encodeURIComponent(code),
  );
  const input = entry.name === section.name ? entry.value : "";
  const position = Number(input);
  const valid = /^\d+$/.test(input) && position >= 1 && position <= section.currentWaitlist;
  const comparison =
    valid && result.status === "ready"
      ? waitlistComparison(
          result.value,
          section.currentEnrolment + section.currentWaitlist,
          position,
        )
      : null;
  const field =
    "mt-1 block h-9 w-full rounded-md border border-input bg-background px-2 text-sm font-normal tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <label className="min-w-40 flex-[2_1_10rem] text-xs font-medium">
          Lecture
          <select
            className={field}
            value={section.name}
            onChange={(e) => {
              setName(e.target.value);
              setEntry({ name: e.target.value, value: "" });
            }}
          >
            {sections.map((s) => (
              <option value={s.name} key={s.name}>
                {s.name} · {s.currentWaitlist} waiting
              </option>
            ))}
          </select>
        </label>
        <label className="flex-[1_1_7rem] text-xs font-medium">
          Your position
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={5}
            className={field + " ph-no-capture"}
            placeholder={`1–${section.currentWaitlist}`}
            value={input}
            onChange={(e) => setEntry({ name: section.name, value: e.target.value })}
            aria-invalid={!!input && !valid}
          />
        </label>
      </div>
      <div aria-live="polite" className="space-y-1 text-sm">
        {input && !valid ? (
          <p>
            Enter a whole number from 1 to {section.currentWaitlist}. Refresh the course if the line
            has changed.
          </p>
        ) : result.status === "error" ? (
          <p>
            Couldn’t load past winters.{" "}
            <Button variant="outline" type="button" size="sm" onClick={retry}>
              Retry
            </Button>
          </p>
        ) : !input ? (
          <p>Enter your spot to compare it with past winters.</p>
        ) : result.status === "loading" ? (
          <p>Checking past winters…</p>
        ) : !comparison ? (
          <p>Too few comparable sections to estimate movement for this lecture.</p>
        ) : (
          <>
            <p>
              <strong>
                {comparison.hits} of {comparison.total} similar sections
              </strong>{" "}
              saw demand fall by at least {position} before waitlists closed.
            </p>
            <p className="text-xs leading-5 text-muted-foreground">
              Demand counts everyone enrolled or waiting. We matched sections of this course within
              25% of this lecture’s demand at about the same time in {comparison.winters} past
              winters. People can leave the line or join behind you, so this comparison can’t
              predict your personal odds.
            </p>
          </>
        )}
      </div>
    </>
  );
}

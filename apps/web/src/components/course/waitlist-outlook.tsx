import type { Course, Section } from "@better-ttb/shared";
import { ChevronDown } from "lucide-react";
import * as React from "react";

import {
  daysToClose,
  waitlistComparison,
  winter,
  type DemandSample,
  type WaitlistComparison,
} from "@/lib/waitlist-outlook";
import { cn } from "@/lib/utils";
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
          {daysToClose(today) > 0 ? (
            <PositionCheck sections={sections} code={course.code} />
          ) : (
            <p className="text-sm">
              Waitlists close today. There’s too little time left to estimate your likelihood.
            </p>
          )}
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
        </div>
      )}
    </div>
  );
}

const outlooks = {
  high: {
    title: "High likelihood",
    advice: "Your spot looks promising. Keep a backup until you’re enrolled.",
    color: "text-emerald-700 dark:text-emerald-400",
    bars: 3,
  },
  medium: {
    title: "Medium likelihood",
    advice: "It could go either way. Stay on the waitlist and keep a backup course ready.",
    color: "text-amber-700 dark:text-amber-400",
    bars: 2,
  },
  low: {
    title: "Low likelihood",
    advice: "Plan on taking another course. You can still stay on the waitlist.",
    color: "text-red-700 dark:text-red-400",
    bars: 1,
  },
  limited: {
    title: "Not enough history",
    advice: "We can’t rate this spot reliably. Stay on the waitlist and keep a backup course ready.",
    color: "text-foreground",
    bars: 0,
  },
};

interface OutlookProps {
  comparison: WaitlistComparison | null;
  position: number;
}

export function OutlookAnswer({ comparison, position }: OutlookProps) {
  const outlook = outlooks[comparison?.level ?? "limited"];
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">Getting in from spot {position}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className={cn("text-xl font-semibold tracking-tight", outlook.color)}>
          {outlook.title}
        </p>
        {outlook.bars > 0 && (
          <span aria-hidden className={cn("flex gap-1", outlook.color)}>
            {[1, 2, 3].map((bar) => (
              <span
                key={bar}
                className={cn(
                  "h-2 w-6 rounded-full",
                  bar <= outlook.bars ? "bg-current" : "bg-muted-foreground/25",
                )}
              />
            ))}
          </span>
        )}
      </div>
      <p className="text-sm">{outlook.advice}</p>
      {outlook.bars > 0 && (
        <p className="text-xs text-muted-foreground">
          This estimate uses past demand. We can’t see who got a seat.
        </p>
      )}
    </div>
  );
}

export function OutlookMethod({ comparison, position }: OutlookProps) {
  return (
    <details className="text-xs leading-5 text-muted-foreground">
      <summary className="w-fit cursor-pointer rounded-sm py-1 font-medium hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        How this works
      </summary>
      <div className="space-y-2 pt-1">
        {comparison ? (
          <p>
            We looked at {comparison.total} similar-sized sections of this course from{" "}
            {comparison.winters} past winters. In {comparison.hits} of them, the total number of
            students enrolled or waiting fell by {position} or more between about this point and
            the waitlist closing. Similar-sized means within 25% of this lecture’s total today.
          </p>
        ) : (
          <p>
            We need at least 3 similar-sized sections of this course from 2 past winters to
            compare, and at least 5 to give a rating.
          </p>
        )}
        {comparison?.level === "limited" ? (
          <p>We need at least 5 sections to give a rating.</p>
        ) : (
          comparison && (
            <p>
              High means that happened in at least 3 of every 4 sections. Low means 1 in 4 or
              fewer. Medium is anything between.
            </p>
          )
        )}
        <p>
          Past counts don’t show who got in. If someone behind you leaves, the total falls but you
          don’t move up. If someone joins behind you, the total can hide movement ahead of you.
        </p>
      </div>
    </details>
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
      <div className="space-y-2 rounded-md bg-muted/50 p-3">
        {/* Always mounted so new ratings are announced. The method stays outside it. */}
        <div aria-live="polite" aria-atomic="true" className="text-sm">
          {input && !valid ? (
            <p>
              Enter a whole number from 1 to {section.currentWaitlist}. Refresh the course if the
              line has changed.
            </p>
          ) : result.status === "error" ? (
            <p>
              Couldn’t load past winters.{" "}
              <Button variant="outline" type="button" size="sm" onClick={retry}>
                Retry
              </Button>
            </p>
          ) : !input ? (
            <p>Enter your waitlist position to see how likely you are to get in.</p>
          ) : result.status === "loading" ? (
            <p>Checking past winters…</p>
          ) : (
            <OutlookAnswer comparison={comparison} position={position} />
          )}
        </div>
        {valid && result.status === "ready" && (
          <OutlookMethod comparison={comparison} position={position} />
        )}
      </div>
    </>
  );
}

import type { DegreeProgram } from "@better-ttb/shared";
import * as React from "react";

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
  CALENDAR_YEARS,
  calendarLabel,
  programInYear,
  programIntake,
  programYear,
  type CalendarYear,
} from "@/lib/degree/calendar";
import { loadProgramCatalog, useProgramCatalogs } from "@/lib/degree/use-programs";
import { DegreeExplorerLink } from "./calendar-select";

export function ProgramYearDialog({
  program,
  onCancel,
  onAdd,
}: {
  program: DegreeProgram;
  onCancel: () => void;
  onAdd: (id: string) => void;
}) {
  const [choice, setChoice] = React.useState<CalendarYear | "exploring" | "">("");
  const browsing = programYear(program.id);
  const year = choice === "exploring" ? browsing : choice;
  const catalogs = useProgramCatalogs(year ? [year] : []);
  const state = year ? catalogs.get(year) : undefined;
  const id = year && programInYear(program.id, year);
  const available = state?.catalog?.programs.some((entry) => entry.id === id);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader className="text-left">
          <p className="pr-5 text-sm font-medium text-muted-foreground">{program.name}</p>
          <DialogTitle className="pr-5 leading-snug">
            When did you join this program?
          </DialogTitle>
          <DialogDescription>
            Requirements can change each year. Use the calendar from when you
            first enrolled in this program. That may differ from the year you
            started at U of T.
          </DialogDescription>
        </DialogHeader>
        <label className="grid min-w-0 gap-1.5 text-sm font-medium">
          Program enrolment
          <select
            className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm font-normal focus-visible:outline-2 focus-visible:outline-ring"
            value={choice}
            onChange={(event) => setChoice(event.target.value as typeof choice)}
          >
            <option disabled value="">Choose when you joined</option>
            {CALENDAR_YEARS.map((edition) => (
              <option key={edition} value={edition}>
                {programIntake(edition)} · {calendarLabel(edition)} calendar
              </option>
            ))}
            <option value="exploring">Just exploring · {calendarLabel(browsing)} calendar</option>
          </select>
        </label>
        <div className="text-sm text-muted-foreground" aria-live="polite">
          {!year ? (
            <>Unsure? Check your program in <DegreeExplorerLink />.</>
          ) : state?.status === "error" ? (
            <>
              Couldn’t load the {calendarLabel(year)} calendar.{" "}
              <button
                type="button"
                className="underline underline-offset-2"
                onClick={() => void loadProgramCatalog(year).catch(() => {})}
              >
                Try again
              </button>
            </>
          ) : state?.status !== "ready" ? (
            <>Checking the {calendarLabel(year)} calendar…</>
          ) : available ? (
            <>
              We’ll use the <strong className="text-foreground">{calendarLabel(year)} requirements</strong>.
              You can change this on the program card.
            </>
          ) : (
            <>
              We couldn’t find {program.code ?? program.name} in the {calendarLabel(year)} calendar.
              Check the program{program.code && " code"} and year in <DegreeExplorerLink />.
            </>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
          <Button
            type="button"
            disabled={!available}
            onClick={() => {
              if (id && available) onAdd(id);
            }}
          >
            Add program
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

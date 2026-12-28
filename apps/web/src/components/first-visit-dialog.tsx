import type { DegreeProgram } from "@better-ttb/shared";
import { Check, ChevronsUpDown } from "lucide-react";
import * as React from "react";

import { PROGRAM_TYPE_LABELS } from "@/components/degree/program-meta";
import { useSetupWrite } from "@/components/first-visit";
import { PlanStarter } from "@/components/plan-starter";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { CURRENT_CALENDAR } from "@/lib/degree/calendar";
import { buildProgramIndex, filterPrograms } from "@/lib/degree/filter";
import { loadProgramCatalog, useProgramCatalog } from "@/lib/degree/use-programs";
import { useDegreePlanStore } from "@/stores/degree";
import { FACULTY_LABELS, type Faculty, useTermStore } from "@/stores/term";

const FACULTIES = Object.keys(FACULTY_LABELS) as Faculty[];

export default function FirstVisitDialog({ onDismiss }: { onDismiss: (created?: boolean) => void }) {
  const [faculty, setFaculty] = React.useState<Faculty | null>(null);
  const [program, setProgram] = React.useState<DegreeProgram | null>(null);

  const write = useSetupWrite();

  function submit(created: boolean) {
    if (!faculty || !program) return;
    write(() => useTermStore.getState().setFaculty(faculty));
    write(() => useDegreePlanStore.getState().addProgram(program.id));
    onDismiss(created);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onDismiss();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] gap-5 overflow-y-auto sm:max-w-md [&_[data-slot=dialog-close]]:-m-2 [&_[data-slot=dialog-close]]:p-2"
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => event.preventDefault()}
      >
        <DialogHeader className="pr-6 text-left">
          <DialogTitle className="leading-snug">Welcome to Better TTB</DialogTitle>
          <DialogDescription>
            Your faculty sets which courses you see first. We’ll add your
            program to the degree planner.
          </DialogDescription>
        </DialogHeader>

        <fieldset className="grid min-w-0 grid-cols-2 gap-2">
          <legend className="mb-2 text-sm font-medium">Faculty</legend>
          {FACULTIES.map((code) => (
            <label
              key={code}
              className="flex min-h-11 cursor-pointer items-center justify-center gap-1 rounded-md border border-input px-2 text-center text-sm font-medium hover:bg-accent has-checked:border-foreground has-checked:bg-secondary has-focus-visible:ring-2 has-focus-visible:ring-ring"
            >
              <input
                className="sr-only"
                type="radio"
                name="faculty"
                value={code}
                checked={faculty === code}
                onChange={() => {
                  setFaculty(code);
                  setProgram(null);
                }}
              />
              {faculty === code && <Check aria-hidden className="size-4 shrink-0" />}
              {FACULTY_LABELS[code]}
            </label>
          ))}
        </fieldset>

        <div className="grid min-w-0 gap-2">
          <span className="text-sm font-medium">Program</span>
          {!faculty ? (
            <Input disabled aria-label="Program" placeholder="Choose a faculty first" />
          ) : program ? (
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-10 justify-between whitespace-normal text-left"
              onClick={() => setProgram(null)}
              aria-label={`Change program, currently ${program.name}`}
              autoFocus
            >
              {program.name}
              <ChevronsUpDown className="text-muted-foreground" />
            </Button>
          ) : (
            <ProgramSearch key={faculty} faculty={faculty} onSelect={setProgram} />
          )}
        </div>

        {program ? (
          <PlanStarter key={program.id} program={program} onFinish={submit} />
        ) : (
          <DialogFooter>
            <Button type="button" disabled>Submit</Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ProgramSearch({
  faculty,
  onSelect,
}: {
  faculty: Faculty;
  onSelect: (program: DegreeProgram) => void;
}) {
  const edition = faculty === "APSC" ? "engineering" : CURRENT_CALENDAR;
  const { status, catalog } = useProgramCatalog(edition);
  const index = React.useMemo(() => buildProgramIndex(catalog?.programs ?? []), [catalog]);
  const [query, setQuery] = React.useState("");
  const { matches, total } = filterPrograms(index, query, "all", 50);

  if (status === "error") {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        Couldn’t load programs.{" "}
        <button
          type="button"
          className="underline underline-offset-2"
          onClick={() => void loadProgramCatalog(edition).catch(() => {})}
        >
          Try again
        </button>
      </p>
    );
  }

  return (
    <Command
      label="Program"
      shouldFilter={false}
      className="h-auto border focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/50"
    >
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder="Search by program name or code"
        className="text-base md:text-sm"
      />
      <CommandList label="Programs" className="max-h-[min(12rem,32dvh)] overscroll-contain p-1">
        {matches.map((entry) => (
          <CommandItem
            key={entry.id}
            value={entry.id}
            onSelect={() => onSelect(entry)}
            className="justify-between py-2"
          >
            <span>{entry.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {faculty === "APSC" ? PROGRAM_TYPE_LABELS[entry.type] : entry.code}
            </span>
          </CommandItem>
        ))}
        {(!matches.length || total > matches.length) && (
          <p role="status" className="p-2 text-xs text-muted-foreground">
            {status === "loading"
              ? "Loading programs…"
              : total
                ? `Showing the first ${matches.length} of ${total}. Type to narrow your search.`
                : "No matching programs. Try another name or code."}
          </p>
        )}
      </CommandList>
    </Command>
  );
}

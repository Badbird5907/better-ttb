import type { DegreeProgram } from "@better-ttb/shared";
import { usePostHog } from "@posthog/react";
import { ArrowLeft, ArrowRight, Check, Layers } from "lucide-react";
import * as React from "react";

import { PROGRAM_TYPE_LABELS, programKind } from "@/components/degree/program-meta";
import { FacultyArt } from "@/components/faculty-art";
import { type SetupSource, useSetupWrite } from "@/components/first-visit";
import { PlanStarter, type SetupMethod } from "@/components/plan-starter";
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
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { facultyCatalog } from "@/lib/degree/calendar";
import { buildProgramIndex, filterPrograms } from "@/lib/degree/filter";
import { loadProgramCatalog, useProgramCatalog } from "@/lib/degree/use-programs";
import { cn } from "@/lib/utils";
import { useDegreePlanStore } from "@/stores/degree";
import { FACULTY_LABELS, type Faculty, useTermStore } from "@/stores/term";

const FACULTIES = Object.keys(FACULTY_LABELS) as Faculty[];

const STEPS = [
  { id: "faculty", label: "Campus" },
  { id: "program", label: "Program" },
  { id: "timetable", label: "Timetable" },
];

export default function FirstVisitDialog({ source, onDismiss, returnFocusRef }: {
  source: SetupSource;
  onDismiss: (created?: boolean) => void;
  returnFocusRef: React.RefObject<HTMLElement | null>;
}) {
  const [faculty, setFaculty] = React.useState<Faculty | null>(null);
  const [program, setProgram] = React.useState<DegreeProgram | null>(null);
  const [method, setMethod] = React.useState<SetupMethod>("blank");
  const [step, setStep] = React.useState(0);
  const title = React.useRef<HTMLHeadingElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const write = useSetupWrite();

  const posthog = usePostHog();
  const [wizardId] = React.useState(() => crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join("-"));
  const lastStep = React.useRef<number | null>(null);
  // Only send the choices relevant to the visible step. Never include search
  // terms, program names, file metadata, courses or free-form input.
  const context = React.useMemo(() => ({
    wizard_id: wizardId,
    source,
    step: STEPS[step]!.id,
    ...(step >= 1 && { faculty }),
    ...(step === 2 && { program_type: program?.type, method }),
  }), [wizardId, source, step, faculty, program, method]);

  React.useEffect(() => {
    // Count revisits, but don't count a re-render or Strict Mode's effect replay.
    if (lastStep.current === step) return;
    const previous = lastStep.current;
    lastStep.current = step;
    if (previous === null) posthog.capture("setup_wizard_opened", context);
    posthog.capture("setup_wizard_step_viewed", {
      ...context,
      ...(previous !== null && { from_step: STEPS[previous]!.id }),
    });
  }, [context, posthog, step]);

  React.useLayoutEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
    if (step !== 1) title.current?.focus({ preventScroll: true });
  }, [step]);

  function submit(created: boolean, year: number | undefined) {
    if (!faculty || !program) return;
    write(() => useTermStore.getState().setFaculty(faculty));
    write(() => useDegreePlanStore.getState().addProgram(program.id));
    posthog.capture("setup_wizard_completed", {
      ...context,
      plan_created: created,
      ...(year && { year_of_study: year }),
    });
    onDismiss(created);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        posthog.capture("setup_wizard_dismissed", context);
        onDismiss();
      }}
    >
      <DialogContent
        className="ph-no-capture ph-mask flex h-dvh max-w-full flex-col gap-0 overflow-hidden rounded-none border-0 p-0 sm:h-[min(92dvh,48rem)] sm:max-w-[min(94vw,66rem)] sm:rounded-2xl sm:border [&_[data-slot=dialog-close]]:-m-2.5 [&_[data-slot=dialog-close]]:rounded-md [&_[data-slot=dialog-close]]:p-3 [&_[data-slot=dialog-close]]:hover:bg-accent"
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => {
          if (!returnFocusRef.current) return;
          event.preventDefault();
          returnFocusRef.current.focus();
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          title.current?.focus();
        }}
      >
        <div className="relative flex min-h-14 shrink-0 items-center justify-center border-b px-12">
          {step > 0 ? (
            <Button type="button" variant="ghost" className="absolute left-2 size-10 sm:w-auto" aria-label="Back" onClick={() => setStep(step - 1)}>
              <ArrowLeft /><span className="hidden sm:inline">Back</span>
            </Button>
          ) : (
            <Layers aria-hidden className="absolute left-5 size-5" />
          )}
          <ol aria-label="Setup progress" className="flex items-center gap-2 text-sm">
            {STEPS.map(({ label }, index) => (
              <li
                key={label}
                aria-current={step === index ? "step" : undefined}
                className="flex items-center gap-2"
              >
                {index > 0 && <span className="h-px w-3 bg-border sm:w-8" />}
                <button
                  type="button"
                  disabled={index >= step}
                  aria-label={label}
                  onClick={() => setStep(index)}
                  className="flex min-h-10 items-center gap-2 rounded-md text-muted-foreground enabled:cursor-pointer enabled:hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className={`grid size-6 place-items-center rounded-full text-xs font-medium ${index === step ? "bg-foreground text-background" : "border"}`}>
                    {index < step ? <Check aria-hidden className="size-3.5" /> : index + 1}
                  </span>
                  <span className={index === step ? "font-medium text-foreground" : "hidden sm:inline"}>{label}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>

        <div ref={panel} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-5 py-6 sm:px-10 sm:py-8">
          <div className={cn("mx-auto grid w-full max-w-[56rem] shrink-0 gap-5", step !== 2 && "my-auto sm:gap-8")}>
            <DialogHeader className="items-center text-center sm:text-center">
              <DialogTitle ref={title} tabIndex={-1} className="text-2xl leading-tight tracking-tight outline-none sm:text-3xl">
                {step === 0 ? "Welcome to Better TTB" : step === 1 ? "Choose your program" : "How would you like to start?"}
              </DialogTitle>
              <DialogDescription className="text-pretty sm:text-base">
                {step === 0
                  ? "Choose your home campus or faculty."
                  : step === 1 && faculty
                    ? `We’ll add your ${FACULTY_LABELS[faculty]} program to the degree planner.`
                    : program && [program.name, programKind(program)].filter(Boolean).join(" · ")}
              </DialogDescription>
            </DialogHeader>

            {step === 0 && (
              <div className="mx-auto grid w-full max-w-3xl grid-cols-2 gap-3 sm:gap-5">
                {FACULTIES.map((code) => (
                  <button
                    key={code}
                    type="button"
                    value={code}
                    onClick={() => {
                      if (faculty !== code) setProgram(null);
                      setFaculty(code);
                      setStep(1);
                    }}
                    className="group cursor-pointer overflow-hidden rounded-xl border text-left transition-[border-color,scale] hover:border-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring motion-safe:active:scale-[.96]"
                  >
                    <div className="aspect-[2/1] overflow-hidden"><FacultyArt faculty={code} /></div>
                    <span className="flex items-center gap-1 p-2.5 text-sm font-semibold tracking-tight sm:gap-2 sm:p-4 sm:text-lg">
                      <span>{FACULTY_LABELS[code]}
                        <span className="block text-xs font-normal tracking-normal text-muted-foreground">
                          {code === "ERIN" ? "Mississauga" : code === "SCAR" ? "Scarborough" : "St. George"}
                        </span>
                      </span>
                      {faculty === code && <Check aria-label="Selected" className="size-4" />}
                      <ArrowRight aria-hidden className="ml-auto hidden size-5 transition-transform sm:block motion-safe:group-hover:translate-x-1" />
                    </span>
                  </button>
                ))}
              </div>
            )}
            {faculty && step === 1 && (
              <ProgramSearch faculty={faculty} selected={program?.id} onSelect={(choice) => {
                if (program?.id !== choice.id) setMethod("blank");
                setProgram(choice);
                setStep(2);
              }} />
            )}
            {program && (
              <div hidden={step !== 2}>
                <PlanStarter
                  key={program.id}
                  program={program}
                  method={method}
                  onMethodChange={(next) => {
                    setMethod(next);
                    posthog.capture("setup_wizard_method_changed", {
                      ...context, previous_method: method, method: next,
                    });
                  }}
                  onFinish={submit}
                />
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ProgramSearch({
  faculty,
  selected,
  onSelect,
}: {
  faculty: Faculty;
  selected: string | undefined;
  onSelect: (program: DegreeProgram) => void;
}) {
  const edition = facultyCatalog(faculty);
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
      className="mx-auto h-auto max-w-xl rounded-xl border [&_[data-slot=command-input-wrapper]]:h-12 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/50"
    >
      <CommandInput
        autoFocus
        value={query}
        onValueChange={setQuery}
        placeholder="Search by name or code"
        className="text-base md:text-sm"
      />
      <CommandList label="Programs" className="h-[min(22rem,46dvh)] max-h-none overscroll-contain p-1">
        {matches.map((entry) => (
          <CommandItem
            key={entry.id}
            value={entry.id}
            onSelect={() => onSelect(entry)}
            className="min-h-11 cursor-pointer justify-between px-3 py-2"
          >
            <span>{entry.name} {entry.id === selected && <Check aria-label="Selected" className="inline size-4" />}</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {(faculty === "ARTSC" && entry.code) || programKind(entry) || PROGRAM_TYPE_LABELS[entry.type]}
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

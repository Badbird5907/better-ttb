import * as React from "react";

import { useSetupWrite } from "@/components/first-visit";
import { PlanStarter, selectClass, type PlanSource } from "@/components/plan-starter";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { curriculumYears } from "@/lib/degree/engineering-plan";
import { useProgramCatalog, loadProgramCatalog } from "@/lib/degree/use-programs";
import { useDegreePlanStore } from "@/stores/degree";

export default function StartPlanDialog({ source, onClose, returnFocusRef }: {
  source: PlanSource;
  returnFocusRef?: React.RefObject<HTMLButtonElement | null>;
  onClose: (created: boolean) => void;
}) {
  const importing = source === "acorn";
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(false); }}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          if (!returnFocusRef?.current) return;
          event.preventDefault();
          returnFocusRef.current.focus();
        }}
        className={importing ? "max-h-[94dvh] overflow-y-auto sm:max-w-4xl sm:p-8" : "max-h-[90dvh] overflow-y-auto sm:max-w-md"}
      >
        <DialogHeader className="pr-5 text-left">
          <DialogTitle>{importing ? "Import from ACORN" : "Start from curriculum"}</DialogTitle>
          <DialogDescription>
            {importing
              ? "Match your assigned sections to Arts & Science and Engineering courses."
              : "Choose your program and year. We’ll add the program to Degree and pin its required courses."}
          </DialogDescription>
        </DialogHeader>
        {importing
          ? <PlanStarter source="acorn" program={null} onFinish={(created) => onClose(created)} />
          : <CurriculumPicker onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function CurriculumPicker({ onClose }: { onClose: (created: boolean) => void }) {
  const { catalog, status } = useProgramCatalog("engineering");
  const write = useSetupWrite();
  const saved = useDegreePlanStore((state) => state.selectedPrograms);
  const [choice, setChoice] = React.useState("");
  const options = catalog?.programs.filter((program) => curriculumYears(program).length);
  const selected = options?.find((p) => p.id === choice) ??
    options?.find((p) => saved.includes(p.id));

  if (status === "error") {
    return (
      <p role="alert" className="text-sm">
        Couldn’t load the Engineering Calendar.{" "}
        <button type="button" className="underline" onClick={() => void loadProgramCatalog("engineering").catch(() => {})}>
          Try again
        </button>
      </p>
    );
  }

  return (
    <>
      <label className="grid min-w-0 gap-2 text-sm font-medium">
        Program
        <select
          className={selectClass}
          disabled={!catalog}
          value={selected?.id ?? ""}
          onChange={(event) => setChoice(event.target.value)}
        >
          <option disabled value="">{catalog ? "Choose a program" : "Loading programs…"}</option>
          {options?.map((program) => (
            <option key={program.id} value={program.id}>
              {program.type === "major" && "EngSci · "}{program.name}
            </option>
          ))}
        </select>
      </label>
      {selected && (
        <PlanStarter
          key={selected.id}
          source="curriculum"
          program={selected}
          onFinish={() => {
            write(() => useDegreePlanStore.getState().addProgram(selected.id));
            onClose(true);
          }}
        />
      )}
    </>
  );
}

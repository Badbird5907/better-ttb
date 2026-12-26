import { usePostHog } from "@posthog/react";
import {
  CalendarDays,
  ChevronDown,
  Copy,
  Download,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { buildIcsCalendar } from "@/lib/ics";
import { parsePlanJson } from "@/lib/plan-io";
import { selectedSectionsFromPlan } from "@/lib/timetable";
import { useActivePlan, useCoursesByKey } from "@/lib/use-active-plan";
import { usePlanStore } from "@/stores/plan";

/** Everything that acts on a whole plan: switch, create, edit, import, export. */
export function PlanMenu() {
  const posthog = usePostHog();
  const plans = usePlanStore((state) => state.plans);
  const setActivePlan = usePlanStore((state) => state.setActivePlan);
  const newPlan = usePlanStore((state) => state.newPlan);
  const renamePlan = usePlanStore((state) => state.renamePlan);
  const duplicatePlan = usePlanStore((state) => state.duplicatePlan);
  const deletePlan = usePlanStore((state) => state.deletePlan);
  const importPlan = usePlanStore((state) => state.importPlan);
  const activePlan = useActivePlan();
  const coursesByKey = useCoursesByKey();
  const importInputRef = React.useRef<HTMLInputElement | null>(null);
  const fileStem = activePlan.name.replace(/\W+/g, "-").toLowerCase();

  function handleRename() {
    const nextName = window.prompt("Rename plan", activePlan.name);

    if (nextName !== null) {
      renamePlan(activePlan.id, nextName);
    }
  }

  function handleDelete() {
    if (plans.length > 1 && window.confirm(`Delete ${activePlan.name}?`)) {
      deletePlan(activePlan.id);
    }
  }

  function exportCalendar() {
    posthog.capture("plan_exported_ics", {
      pinned_course_count: activePlan.pinned.length,
    });
    downloadText(
      `${fileStem}-timetable.ics`,
      "text/calendar;charset=utf-8",
      buildIcsCalendar({
        calendarName: activePlan.name,
        selectedSections: selectedSectionsFromPlan(activePlan, coursesByKey),
      }),
    );
  }

  function exportPlan() {
    posthog.capture("plan_exported_json", {
      pinned_course_count: activePlan.pinned.length,
    });
    downloadText(
      `${fileStem}-plan.json`,
      "application/json",
      JSON.stringify(activePlan, null, 2),
    );
  }

  async function importPlanFile(file: File) {
    const plan = parsePlanJson(await file.text());

    if (!plan) {
      window.alert("That file isn't a Better TTB plan. Choose a .json file saved with “Save plan file”.");
      return;
    }

    importPlan(plan, `${plan.name} Import`);
    posthog.capture("plan_imported", {
      pinned_course_count: plan.pinned.length,
    });
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-w-0 shrink gap-1 px-2.5"
          >
            <span className="sr-only">Plan: </span>
            <span className="max-w-24 truncate sm:max-w-40">{activePlan.name}</span>
            <ChevronDown className="text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuRadioGroup value={activePlan.id} onValueChange={setActivePlan}>
            {plans.map((plan) => (
              <DropdownMenuRadioItem key={plan.id} value={plan.id}>
                <span className="truncate">{plan.name}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuItem onSelect={() => newPlan(activePlan.sessions)}>
            <Plus />
            New plan
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={handleRename}>
            <Pencil />
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => duplicatePlan(activePlan.id)}>
            <Copy />
            Duplicate
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            disabled={plans.length <= 1}
            onSelect={handleDelete}
          >
            <Trash2 />
            Delete
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={coursesByKey.size === 0}
            onSelect={exportCalendar}
          >
            <CalendarDays />
            Export calendar (.ics)
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={exportPlan}>
            <Download />
            Save plan file
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => importInputRef.current?.click()}>
            <Upload />
            Open plan file
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <input
        ref={importInputRef}
        type="file"
        accept="application/json"
        aria-label="Plan file"
        className="hidden"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";

          if (file) {
            void importPlanFile(file);
          }
        }}
      />
    </>
  );
}

function downloadText(filename: string, type: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");

  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

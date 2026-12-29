import { usePostHog } from "@posthog/react";
import { useNavigate } from "@tanstack/react-router";
import { BookOpen, Upload, CalendarDays, ChevronDown, GitBranch, Layers2, Pencil, Plus } from "lucide-react";
import * as React from "react";

import { CalendarExportNotice } from "@/components/calendar-export-notice";
import { SignInItem } from "@/components/more-menu";
import { PlanLabel, PlansDialog } from "@/components/plans-dialog";
import { RenamePlanDialog } from "@/components/rename-plan-dialog";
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
import { downloadText, fileStem } from "@/lib/download";
import { buildIcsCalendar, calendarOmissions } from "@/lib/ics";
import { describeVariation, groupPlans, mainPlanOf } from "@/lib/plan-variations";
import { selectedSectionsFromPlan } from "@/lib/timetable";
import { useActivePlan, useCoursesByKey } from "@/lib/use-active-plan";
import { useAccountStore, useCanSignIn } from "@/stores/account";
import type { PlanSource } from "@/components/plan-starter";
import { useTermStore } from "@/stores/term";
import { usePlanStore } from "@/stores/plan";

const StartPlanDialog = React.lazy(() => import("./start-plan-dialog"));

/** Switches plans and starts new ones. Everything else is in the plans dialog. */
export function PlanMenu() {
  const posthog = usePostHog();
  const navigate = useNavigate();
  const engineering = useTermStore((state) => state.faculty === "APSC");
  const [source, setSource] = React.useState<PlanSource | null>(null);
  const plans = usePlanStore((state) => state.plans);
  const setActivePlan = usePlanStore((state) => state.setActivePlan);
  const newPlan = usePlanStore((state) => state.newPlan);
  const createVariation = usePlanStore((state) => state.createVariation);
  const activePlan = useActivePlan();
  const coursesByKey = useCoursesByKey();
  const signedIn = useAccountStore((state) => state.user !== null);
  const canSignIn = useCanSignIn();
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [renameOpen, setRenameOpen] = React.useState(false);
  const [exportOmissions, setExportOmissions] = React.useState<string[]>([]);
  const [exportNoticeOpen, setExportNoticeOpen] = React.useState(false);
  const mainPlan = mainPlanOf(plans, activePlan);
  const groups = groupPlans(plans);
  const mains = groups.map((group) => group.main);
  const fullName = mainPlan ? `${mainPlan.name} / ${activePlan.name}` : activePlan.name;

  function addVariation() {
    createVariation(activePlan.id);
    posthog.capture("plan_variation_created", { source: "menu" });
  }

  function exportCalendar() {
    posthog.capture("plan_exported_ics", {
      pinned_course_count: activePlan.pinned.length,
    });
    const selectedSections = selectedSectionsFromPlan(activePlan, coursesByKey);
    downloadText(
      `${fileStem(activePlan.name)}-timetable.ics`,
      "text/calendar;charset=utf-8",
      buildIcsCalendar({ calendarName: activePlan.name, selectedSections }),
    );
    const omissions = calendarOmissions(selectedSections);
    setExportOmissions(omissions);
    setExportNoticeOpen(omissions.length > 0);
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={triggerRef}
            type="button"
            variant="ghost"
            size="sm"
            className="min-w-0 shrink gap-1 px-2.5"
            title={fullName}
          >
            <span className="sr-only">Plan: </span>
            {mainPlan && (
              <span className="hidden shrink-0 gap-1 font-normal text-muted-foreground lg:flex">
                <span className="max-w-20 truncate xl:max-w-28">{mainPlan.name}</span>/
              </span>
            )}
            <span className="max-w-24 truncate sm:max-w-40">{activePlan.name}</span>
            <ChevronDown className="text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          collisionPadding={8}
          className="flex w-72 flex-col overflow-hidden"
        >
          <DropdownMenuRadioGroup
            value={activePlan.id}
            onValueChange={setActivePlan}
            className="min-h-0 overflow-y-auto"
          >
            {groups.map(({ main, variations }) => (
              <React.Fragment key={main.id}>
                <DropdownMenuRadioItem value={main.id}>
                  <PlanLabel plan={main} among={mains} />
                </DropdownMenuRadioItem>
                {variations.map((variation) => (
                  <DropdownMenuRadioItem
                    key={variation.id}
                    value={variation.id}
                    className="pl-12"
                  >
                    <span className="min-w-0">
                      <span className="block truncate">{variation.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {describeVariation(main, variation)}
                      </span>
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </React.Fragment>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={addVariation}>
            <GitBranch />
            <span className="truncate">New variation of {(mainPlan ?? activePlan).name}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => newPlan(activePlan.sessions)}>
            <Plus />
            New plan
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setSource("acorn")}>
            <Upload />
            Import from ACORN
          </DropdownMenuItem>
          {engineering && (
            <DropdownMenuItem onSelect={() => setSource("curriculum")}>
              <BookOpen />
              Start from curriculum
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setRenameOpen(true)}>
            <Pencil />
            <span className="truncate">Rename {activePlan.name}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialogOpen(true)}>
            <Layers2 />
            Compare and manage plans
          </DropdownMenuItem>
          <DropdownMenuItem disabled={coursesByKey.size === 0} onSelect={exportCalendar}>
            <CalendarDays />
            Export calendar (.ics)
          </DropdownMenuItem>
          {canSignIn && !signedIn && (
            <>
              <DropdownMenuSeparator />
              <SignInItem returnFocusRef={triggerRef} />
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {source && (
        <React.Suspense fallback={null}>
          <StartPlanDialog
            source={source}
            returnFocusRef={triggerRef}
            onClose={(created) => {
              setSource(null);
              if (created) void navigate({ to: "/timetable" });
            }}
          />
        </React.Suspense>
      )}
      <PlansDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        returnFocusRef={triggerRef}
      />
      <RenamePlanDialog
        plan={activePlan}
        open={renameOpen}
        onOpenChange={setRenameOpen}
        returnFocusRef={triggerRef}
      />
      <CalendarExportNotice
        omissions={exportOmissions}
        open={exportNoticeOpen}
        onOpenChange={setExportNoticeOpen}
        returnFocusRef={triggerRef}
      />
    </>
  );
}

import { usePostHog } from "@posthog/react";
import { useHotkey } from "@tanstack/react-hotkeys";
import { formatDay, millisofdayToHHMM, type Course } from "@better-ttb/shared";
import {
  Check,
  ChevronLeft,
  Copy,
  Download,
  Ellipsis,
  GitBranch,
  ListTree,
  Pencil,
  Plus,
  Trash2,
  Unlink,
  Upload,
} from "lucide-react";
import * as React from "react";
import * as ReactDOM from "react-dom";

import { WeekGrid } from "@/components/timetable/WeekGrid";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { describeBlocks, describeCourseCount } from "@/lib/candidate-metrics";
import { formatCredits } from "@/lib/credits";
import { downloadText, fileStem } from "@/lib/download";
import { parsePlanJson } from "@/lib/plan-io";
import {
  describeVariation,
  diffPlans,
  findUngroupedCopies,
  groupPlans,
  mainPlanOf,
  type PlanChange,
} from "@/lib/plan-variations";
import { TERMS, TERM_LABELS, isTerm, otherTerm } from "@/lib/term";
import {
  activeMeetingsForTerm,
  buildTermBlocks,
  computeCreditTotals,
  courseAppliesToTerm,
  pinnedKey,
  selectedSectionsFromPlan,
  type Term,
  type TimetableBlock,
} from "@/lib/timetable";
import { useActivePlan, useCoursesByKey } from "@/lib/use-active-plan";
import { cn } from "@/lib/utils";
import { usePlanStore, type Plan, type PlanStore } from "@/stores/plan";
import { useTermStore } from "@/stores/term";

const NO_COMPARISON = "none";

interface PlansDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Focused on close: the dialog has no trigger of its own to go back to. */
  returnFocusRef: React.RefObject<HTMLElement | null>;
}

/** Every plan with its variations, and a side-by-side view of any two. */
export function PlansDialog({ open, onOpenChange, returnFocusRef }: PlansDialogProps) {
  /** Set while plans are being ticked, which Escape leaves before the dialog. */
  const stopTickingRef = React.useRef<(() => void) | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex h-[min(50rem,calc(100dvh-1rem))] max-w-[calc(100%-1rem)] flex-col gap-0 overflow-hidden p-0 sm:h-[min(50rem,calc(100dvh-2rem))] sm:max-w-[min(64rem,calc(100%-2rem))]"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          focusSelectedRow(event.currentTarget as HTMLElement);
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
        onEscapeKeyDown={(event) => {
          // Radix listens on the document, so the name field can't stop this itself.
          if (event.target instanceof HTMLElement && event.target.dataset.edited) {
            event.preventDefault();
          } else if (stopTickingRef.current) {
            event.preventDefault();
            stopTickingRef.current();
          }
        }}
      >
        <div className="border-b px-5 py-4">
          <DialogTitle className="text-base">Your plans</DialogTitle>
          <DialogDescription className="sr-only">
            Organize your plans and variations, and compare their timetables.
          </DialogDescription>
        </div>
        <PlansManager stopTickingRef={stopTickingRef} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function focusSelectedRow(container: HTMLElement | null) {
  container?.querySelector<HTMLElement>("[data-plan-row][aria-current]")?.focus();
}

interface UndoStep {
  message: string;
  before: Pick<PlanStore, "plans" | "activePlanId" | "history">;
  selectedId: string;
  /** Undo is only offered while nothing else has touched the plans. */
  after: Plan[];
}

function PlansManager({
  stopTickingRef,
  onClose,
}: {
  stopTickingRef: React.RefObject<(() => void) | null>;
  onClose: () => void;
}) {
  const posthog = usePostHog();
  const plans = usePlanStore((state) => state.plans);
  const activePlan = useActivePlan();
  const [selectedId, setSelectedId] = React.useState(activePlan.id);
  /** Phones show either the list or the selected plan. Wider screens show both. */
  const [pane, setPane] = React.useState<"list" | "plan">("list");
  /** A plan that was just added, whose name is ready to be typed over. */
  const [namingId, setNamingId] = React.useState<string | null>(null);
  const [undoStep, setUndoStep] = React.useState<UndoStep | null>(null);
  const [importFailed, setImportFailed] = React.useState(false);
  /** The plans ticked for deletion, or null when the list isn't being ticked. */
  const [tickedIds, setTicked] = React.useState<ReadonlySet<string> | null>(null);
  // The last plan can't be deleted, so there is nothing to tick then.
  const ticked = plans.length > 1 ? tickedIds : null;
  const lastTickedRef = React.useRef<string | null>(null);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const backRef = React.useRef<HTMLButtonElement>(null);
  const importInputRef = React.useRef<HTMLInputElement>(null);
  const selected = plans.find((plan) => plan.id === selectedId) ?? activePlan;
  const groups = groupPlans(plans);
  const copies = findUngroupedCopies(plans);
  const listed = groups.flatMap((group) => [group.main, ...group.variations]);
  const toDelete = ticked ? listed.filter((plan) => ticked.has(plan.id)) : [];
  const allTicked = toDelete.length === plans.length;

  /** Runs a change to the list of plans and offers to undo it. */
  function change(message: string, action: () => void) {
    const before = usePlanStore.getState();
    action();
    setUndoStep({
      message,
      before,
      selectedId: selected.id,
      after: usePlanStore.getState().plans,
    });
  }

  const undoable = undoStep?.after === plans ? undoStep : null;

  function undo({ before, selectedId: previousId }: UndoStep) {
    usePlanStore.getState().restorePlans(before);
    setUndoStep(null);
    setSelectedId(previousId);
    window.setTimeout(() => focusSelectedRow(rootRef.current));
  }

  // The timetable page has its own Mod+Z, which stands down while a dialog is open.
  useHotkey("Mod+Z", () => undoable && undo(undoable), {
    enabled: undoable !== null,
    ignoreInputs: true,
    conflictBehavior: "allow",
  });

  /** Moves focus to the selected plan when the button that had it is gone. */
  function keepFocus() {
    window.setTimeout(() => {
      const root = rootRef.current;

      if (root && !root.contains(document.activeElement)) {
        focusSelectedRow(root);
      }
    });
  }

  function stopTicking() {
    setTicked(null);
    lastTickedRef.current = null;
  }

  // Or it would come back with the next plan that is added.
  React.useEffect(() => {
    if (plans.length <= 1) {
      stopTicking();
    }
  }, [plans.length]);

  const isTicking = ticked !== null;

  React.useEffect(() => {
    stopTickingRef.current = isTicking ? stopTicking : null;

    return () => {
      stopTickingRef.current = null;
    };
  }, [isTicking, stopTickingRef]);

  /** Ticks or unticks a plan, or with `extend` everything since the last one. */
  function tick(planId: string, extend: boolean) {
    const ids = listed.map((plan) => plan.id);
    const to = ids.indexOf(planId);
    const from = extend && lastTickedRef.current ? ids.indexOf(lastTickedRef.current) : -1;
    const range = from === -1 ? [planId] : ids.slice(Math.min(from, to), Math.max(from, to) + 1);
    const next = new Set(ticked);
    const add = !next.has(planId);

    range.forEach((id) => (add ? next.add(id) : next.delete(id)));
    lastTickedRef.current = planId;
    setTicked(next);
    // Wider screens show the plan alongside, to check it's the right one.
    setNamingId(null);
    setSelectedId(planId);
  }

  function deleteTicked() {
    const ids = toDelete.map((plan) => plan.id);

    change(
      toDelete.length === 1 ? `${toDelete[0]!.name} deleted.` : `${toDelete.length} plans deleted.`,
      () => usePlanStore.getState().deletePlans(ids),
    );
    stopTicking();

    if (ids.includes(selected.id)) {
      setSelectedId(usePlanStore.getState().activePlanId);
    }

    keepFocus();
  }

  function rowProps(plan: Plan) {
    return {
      plan,
      current: plan.id === activePlan.id,
      selected: plan.id === selected.id,
      ticked: ticked && ticked.has(plan.id),
      onSelect: (event: React.MouseEvent) =>
        ticked ? tick(plan.id, event.shiftKey) : openPane(plan.id),
    };
  }

  function openPane(planId: string) {
    setNamingId(null);
    setSelectedId(planId);
    // Whichever of these is hidden at this width ignores the call.
    ReactDOM.flushSync(() => setPane("plan"));
    backRef.current?.focus();
  }

  function closePane() {
    ReactDOM.flushSync(() => setPane("list"));
    focusSelectedRow(rootRef.current);
  }

  function showNewPlan(planId: string) {
    setNamingId(planId);
    setSelectedId(planId);
    setPane("plan");
  }

  async function importPlanFile(file: File) {
    const plan = parsePlanJson(await file.text());

    setImportFailed(!plan);

    if (!plan) {
      return;
    }

    showNewPlan(usePlanStore.getState().importPlan(plan));
    posthog.capture("plan_imported", { pinned_course_count: plan.pinned.length });
  }

  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 md:grid md:grid-cols-[14rem_minmax(0,1fr)] lg:grid-cols-[17rem_minmax(0,1fr)]">
        <div
          className={cn(
            "h-full min-h-0 flex-col md:flex md:border-r",
            pane === "list" ? "flex" : "hidden",
          )}
        >
          {plans.length > 1 && (
            <div className="flex items-center justify-between gap-2 px-2 pt-2">
              {ticked ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="px-2.5"
                  onClick={() => {
                    setTicked(new Set(allTicked ? [] : listed.map((plan) => plan.id)));
                    lastTickedRef.current = null;
                  }}
                >
                  {allTicked ? "Select none" : "Select all"}
                </Button>
              ) : (
                <span className="px-2.5 text-sm text-muted-foreground">{plans.length} plans</span>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="px-2.5"
                onClick={() => (ticked ? stopTicking() : setTicked(new Set()))}
              >
                {ticked ? "Cancel" : "Select"}
              </Button>
            </div>
          )}
          <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2" aria-label="Plans">
            {groups.map(({ main, variations }) => (
              <li key={main.id}>
                <PlanRow {...rowProps(main)} detail={describeCourseCount(main)} />
                {variations.length > 0 && (
                  <ul className="ml-4 border-l pl-1.5" aria-label={`Variations of ${main.name}`}>
                    {variations.map((variation) => (
                      <li key={variation.id}>
                        <PlanRow
                          {...rowProps(variation)}
                          detail={describeVariation(main, variation)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>

          {!ticked && copies.length > 0 && (
            <div className="border-t px-4 py-3 text-xs text-muted-foreground">
              {copies.length === 1
                ? "1 plan looks like a copy of another. "
                : `${copies.length} plans look like copies of others. `}
              <button
                type="button"
                className="rounded-sm font-medium text-foreground underline underline-offset-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                onClick={() => {
                  change(
                    copies.length === 1 ? "1 copy grouped." : `${copies.length} copies grouped.`,
                    () =>
                      copies.forEach(({ planId, mainId }) =>
                        usePlanStore.getState().movePlan(planId, mainId),
                      ),
                  );
                  keepFocus();
                }}
              >
                Group as variations
              </button>
            </div>
          )}

          <div className="border-t p-2">
            {!ticked && importFailed && (
              <p role="alert" className="px-2 pt-1 pb-2 text-xs">
                That isn&apos;t a Better TTB plan. Choose a .json file saved with
                &ldquo;Save plan file&rdquo;.
              </p>
            )}
            {ticked && (
              <>
                {allTicked && (
                  <p className="px-2 pt-1 pb-2 text-xs text-muted-foreground">
                    Leave at least one plan unselected.
                  </p>
                )}
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="w-full"
                  disabled={toDelete.length === 0 || allTicked}
                  onClick={deleteTicked}
                >
                  <Trash2 />
                  {toDelete.length === 0
                    ? "Delete"
                    : `Delete ${toDelete.length} ${toDelete.length === 1 ? "plan" : "plans"}`}
                </Button>
              </>
            )}
            <div className={cn("flex flex-wrap gap-1", ticked && "hidden")}>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  usePlanStore.getState().newPlan(activePlan.sessions);
                  showNewPlan(usePlanStore.getState().activePlanId);
                }}
              >
                <Plus />
                New plan
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => importInputRef.current?.click()}
              >
                <Upload />
                Import plan
              </Button>
            </div>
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
          </div>
        </div>

        <div
          className={cn(
            "h-full min-h-0 min-w-0 flex-col md:flex",
            pane === "plan" ? "flex" : "hidden",
          )}
        >
          <div className="px-2 pt-2 md:hidden">
            <Button ref={backRef} type="button" variant="ghost" size="sm" onClick={closePane}>
              <ChevronLeft />
              All plans
            </Button>
          </div>
          <PlanDetail
            key={selected.id}
            plan={selected}
            plans={plans}
            naming={selected.id === namingId}
            onSelect={setSelectedId}
            onAdded={showNewPlan}
            onChange={change}
            onFocusLost={keepFocus}
            onClose={onClose}
          />
        </div>
      </div>

      <div role="status">
        {undoable && (
          <div className="flex items-center justify-between gap-3 border-t bg-muted/50 px-5 py-2 text-sm">
            <span className="line-clamp-2 min-w-0 break-words">{undoable.message}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => undo(undoable)}>
              Undo
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function PlanRow({
  plan,
  detail,
  current,
  selected,
  ticked,
  onSelect,
}: {
  plan: Plan;
  detail: string;
  current: boolean;
  selected: boolean;
  /** Null when the list isn't being ticked. */
  ticked: boolean | null;
  onSelect: (event: React.MouseEvent) => void;
}) {
  return (
    <button
      type="button"
      data-plan-row
      role={ticked === null ? undefined : "checkbox"}
      aria-checked={ticked ?? undefined}
      aria-current={selected || undefined}
      title={`${plan.name}\n${detail}`}
      onClick={onSelect}
      className={cn(
        "flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left outline-none select-none transition-colors hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50",
        selected && "md:bg-muted md:hover:bg-muted",
      )}
    >
      {ticked !== null && (
        <span
          aria-hidden="true"
          className={cn(
            "flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-muted-foreground",
            ticked && "border-primary bg-primary text-primary-foreground",
          )}
        >
          {ticked && <Check className="size-3" strokeWidth={3} />}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{plan.name}</span>
          {current && <span className="shrink-0 text-xs text-foreground/70">Current</span>}
        </span>
        <span className="block truncate text-xs text-foreground/70">{detail}</span>
      </span>
    </button>
  );
}

function PlanDetail({
  plan,
  plans,
  naming,
  onSelect,
  onAdded,
  onChange,
  onFocusLost,
  onClose,
}: {
  plan: Plan;
  plans: Plan[];
  naming: boolean;
  onSelect: (planId: string) => void;
  onAdded: (planId: string) => void;
  onChange: (message: string, action: () => void) => void;
  onFocusLost: () => void;
  onClose: () => void;
}) {
  const posthog = usePostHog();
  const store = usePlanStore.getState;
  const nameRef = React.useRef<HTMLInputElement>(null);
  const coursesByKey = useCoursesByKey();
  const appTerm = useTermStore((state) => state.term);
  const main = mainPlanOf(plans, plan);
  /** Null until the user picks: a variation is then shown next to its main plan. */
  const [pickedId, setPickedId] = React.useState<string | null>(null);
  const compareId = pickedId ?? main?.id ?? NO_COMPARISON;
  const other = plans.find((entry) => entry.id === compareId && entry !== plan) ?? null;
  const changes = other ? diffPlans(other, plan) : [];
  // Starts on the term where the two differ, when that is only one of them.
  const [term, setTerm] = React.useState<Term>(() =>
    changes.length > 0 && !changes.some((change) => changeAppliesToTerm(change, appTerm))
      ? otherTerm(appTerm)
      : appTerm,
  );
  const { mine, theirs, sharedKeys } = React.useMemo(() => {
    const blocksFor = (entry: Plan) =>
      buildTermBlocks(selectedSectionsFromPlan(entry, coursesByKey), term).blocks;
    const mine = blocksFor(plan);
    const theirs = other ? blocksFor(other) : [];
    const theirKeys = new Set(theirs.map((block) => block.sectionKey));

    return {
      mine,
      theirs,
      sharedKeys: new Set(
        mine.map((block) => block.sectionKey).filter((key) => theirKeys.has(key)),
      ),
    };
  }, [coursesByKey, other, plan, term]);
  const figuresFor = (entry: Plan, blocks: TimetableBlock[]) => [
    `${formatCredits(computeCreditTotals(entry, coursesByKey)[term])} credits`,
    ...describeBlocks(blocks),
  ];
  const myFigures = figuresFor(plan, mine);
  const theirFigures = other && figuresFor(other, theirs);

  const isEmpty = plan.pinned.length === 0;
  const hasVariations = plans.some((entry) => entry.variantOf === plan.id);
  let hint: string | null = null;

  if (!other && isEmpty) {
    hint = "No courses yet. Open the plan to add some.";
  } else if (!other && !main && !hasVariations) {
    hint =
      "Make a variation to try a different timetable. This plan stays as it is, and you can compare the two here.";
  }

  function openPlan() {
    store().setActivePlan(plan.id);
    onClose();
  }

  function addVariation() {
    const variation = store().createVariation(plan.id);
    posthog.capture("plan_variation_created", { source: "manager" });

    if (variation) {
      onAdded(variation.id);
    }
  }

  function replaceMain() {
    if (!main) {
      return;
    }

    onChange(`${main.name} replaced with ${plan.name}.`, () =>
      store().promoteVariation(plan.id),
    );
    posthog.capture("plan_variation_promoted", { change_count: changes.length });
    onSelect(main.id);
    onFocusLost();
  }

  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pt-3 pb-5 md:pt-5">
      <div className="flex flex-wrap items-center gap-2">
        <PlanNameInput plan={plan} naming={naming} inputRef={nameRef} />
        <Button type="button" size="sm" onClick={openPlan}>
          Open plan
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={addVariation}>
          <GitBranch />
          New variation
        </Button>
        <PlanActionsMenu
          plan={plan}
          plans={plans}
          nameRef={nameRef}
          onSelect={onSelect}
          onAdded={onAdded}
          onChange={onChange}
          onFocusLost={onFocusLost}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs value={term} onValueChange={(value) => isTerm(value) && setTerm(value)}>
          <TabsList aria-label="Term to show">
            {TERMS.map((entry) => (
              <TabsTrigger key={entry} value={entry}>
                {TERM_LABELS[entry]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {plans.length > 1 && (
          <CompareSelect plan={plan} plans={plans} other={other} onPick={setPickedId} />
        )}
      </div>

      <div className={cn("grid gap-x-4", other && "grid-cols-2")}>
        {other && theirFigures && (
          <PlanPreview
            name={other.name}
            blocks={theirs}
            alignWith={mine}
            sharedKeys={sharedKeys}
            figures={theirFigures}
            otherFigures={myFigures}
          />
        )}
        {(other || !isEmpty) && (
          <PlanPreview
            name={other ? plan.name : null}
            blocks={mine}
            alignWith={theirs}
            sharedKeys={sharedKeys}
            figures={myFigures}
            otherFigures={theirFigures}
          />
        )}
      </div>

      {other && (
        <Differences
          base={other}
          plan={plan}
          changes={changes}
          term={term}
          coursesByKey={coursesByKey}
          onShowTerm={setTerm}
        />
      )}

      {hint && <p className="max-w-prose text-sm text-muted-foreground">{hint}</p>}

      {main && other === main && changes.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <p className="min-w-0 flex-1 basis-64 text-sm break-words text-muted-foreground">
            {main.name} takes on this variation&apos;s courses, sections and rules, and the
            variation is removed.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="max-w-full min-w-0 shrink"
            onClick={replaceMain}
          >
            <span className="truncate">Replace {main.name} with this</span>
          </Button>
        </div>
      )}
    </div>
  );
}

/** The plan's name, saved on Enter or when focus leaves. */
function PlanNameInput({
  plan,
  naming,
  inputRef,
}: {
  plan: Plan;
  naming: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const [name, setName] = React.useState(plan.name);

  React.useEffect(() => setName(plan.name), [plan.name]);

  React.useEffect(() => {
    if (naming) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [inputRef, naming]);

  function save() {
    if (name.trim() && name.trim() !== plan.name) {
      usePlanStore.getState().renamePlan(plan.id, name);
    } else {
      setName(plan.name);
    }
  }

  return (
    <Input
      ref={inputRef}
      aria-label="Plan name"
      data-edited={name !== plan.name || undefined}
      value={name}
      onChange={(event) => setName(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          save();
          event.currentTarget.select();
        } else if (event.key === "Escape") {
          setName(plan.name);
        }
      }}
      className="h-8 min-w-40 flex-1 basis-full font-medium sm:basis-0"
    />
  );
}

function PlanActionsMenu({
  plan,
  plans,
  nameRef,
  onSelect,
  onAdded,
  onChange,
  onFocusLost,
}: {
  plan: Plan;
  plans: Plan[];
  nameRef: React.RefObject<HTMLInputElement | null>;
  onSelect: (planId: string) => void;
  onAdded: (planId: string) => void;
  onChange: (message: string, action: () => void) => void;
  onFocusLost: () => void;
}) {
  const posthog = usePostHog();
  const store = usePlanStore.getState;
  const main = mainPlanOf(plans, plan);
  const mains = groupPlans(plans).map((group) => group.main);
  const renamingRef = React.useRef(false);
  const targets = mains.filter((target) => target !== plan && target !== main);

  function savePlanFile() {
    posthog.capture("plan_exported_json", { pinned_course_count: plan.pinned.length });
    downloadText(
      `${fileStem(plan.name)}-plan.json`,
      "application/json",
      JSON.stringify(plan, null, 2),
    );
  }

  function remove() {
    onChange(`${plan.name} deleted.`, () => store().deletePlan(plan.id));
    onSelect(main?.id ?? store().activePlanId);
    onFocusLost();
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm">
          <Ellipsis />
          <span className="sr-only">More for {plan.name}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-60"
        onCloseAutoFocus={(event) => {
          if (renamingRef.current) {
            renamingRef.current = false;
            event.preventDefault();
            nameRef.current?.focus();
            nameRef.current?.select();
          }
        }}
      >
        <DropdownMenuItem onSelect={() => (renamingRef.current = true)}>
          <Pencil />
          Rename
        </DropdownMenuItem>
        {main && (
          <DropdownMenuItem
            onSelect={() =>
              onChange(`${plan.name} is now its own plan.`, () =>
                store().movePlan(plan.id, null),
              )
            }
          >
            <Unlink />
            Make it a separate plan
          </DropdownMenuItem>
        )}
        {targets.length > 0 && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger className="gap-2 [&_svg:not([class*='size-'])]:size-4">
              <ListTree className="text-muted-foreground" />
              Make it a variation of
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-h-72 max-w-60 overflow-y-auto">
              {targets.map((target) => (
                <DropdownMenuItem
                  key={target.id}
                  onSelect={() =>
                    onChange(`${plan.name} is now a variation of ${target.name}.`, () =>
                      store().movePlan(plan.id, target.id),
                    )
                  }
                >
                  <PlanLabel plan={target} among={mains} />
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        <DropdownMenuItem
          onSelect={() => {
            store().duplicatePlan(plan.id);
            onAdded(store().activePlanId);
          }}
        >
          <Copy />
          Copy to a separate plan
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={savePlanFile}>
          <Download />
          Save plan file
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          disabled={plans.length <= 1}
          onSelect={remove}
        >
          <Trash2 />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A plan's name, with its course count when another plan has the same name. */
export function PlanLabel({ plan, among }: { plan: Plan; among: readonly Plan[] }) {
  const ambiguous = among.some((entry) => entry !== plan && entry.name === plan.name);

  return (
    <span className="min-w-0">
      <span className="block truncate">{plan.name}</span>
      {ambiguous && (
        <span className="block truncate text-xs text-muted-foreground">
          {describeCourseCount(plan)}
        </span>
      )}
    </span>
  );
}

function CompareSelect({
  plan,
  plans,
  other,
  onPick,
}: {
  plan: Plan;
  plans: Plan[];
  other: Plan | null;
  onPick: (planId: string) => void;
}) {
  const entries = groupPlans(plans)
    .flatMap((group) => [group.main, ...group.variations])
    .filter((entry) => entry !== plan)
    .map((entry) => ({ entry, path: planPath(plans, entry) }));
  const label = other ? `Compare with ${planPath(plans, other)}` : "Compare with…";

  return (
    <Select value={other?.id ?? ""} onValueChange={onPick}>
      <SelectTrigger size="sm" className="max-w-full min-w-0 sm:max-w-80" aria-label={label}>
        <SelectValue placeholder={label}>
          <span className="truncate">{label}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" align="end" className="max-w-80">
        {other && <SelectItem value={NO_COMPARISON}>Stop comparing</SelectItem>}
        {entries.map(({ entry, path }) => (
          <SelectItem key={entry.id} value={entry.id}>
            <span className="min-w-0 break-words">
              {path}
              {entries.some((each) => each.entry !== entry && each.path === path) && (
                <span className="block text-xs text-muted-foreground">
                  {describeCourseCount(entry)}
                </span>
              )}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function PlanPreview({
  name,
  blocks,
  alignWith,
  sharedKeys,
  figures,
  otherFigures,
}: {
  /** Left out when there is only one timetable, already named above it. */
  name: string | null;
  blocks: TimetableBlock[];
  alignWith: TimetableBlock[];
  sharedKeys: ReadonlySet<string>;
  figures: string[];
  otherFigures: string[] | null;
}) {
  return (
    <section className="row-span-3 grid min-w-0 grid-rows-subgrid gap-y-1.5">
      {name && <h3 className="truncate text-sm font-medium">{name}</h3>}
      {/* Only a picture here: the blocks open nothing, so keep them out of the way. */}
      <div inert>
        <WeekGrid
          blocks={blocks}
          alignWith={alignWith}
          mutedSectionKeys={sharedKeys}
          compact
          labelled
          className="lg:text-[10px]"
        />
      </div>
      <p className="text-xs tabular-nums text-muted-foreground">
        {figures.map((figure, index) => (
          <React.Fragment key={figure}>
            {index > 0 && " · "}
            <span
              className={cn(
                "whitespace-nowrap",
                otherFigures && !otherFigures.includes(figure) && "font-medium text-foreground",
              )}
            >
              {figure}
            </span>
          </React.Fragment>
        ))}
      </p>
    </section>
  );
}

/** What differs in the term on screen, laid out under the two timetables. */
function Differences({
  base,
  plan,
  changes,
  term,
  coursesByKey,
  onShowTerm,
}: {
  base: Plan;
  plan: Plan;
  changes: PlanChange[];
  term: Term;
  coursesByKey: Map<string, Course>;
  onShowTerm: (term: Term) => void;
}) {
  const shown = changes.filter((change) => changeAppliesToTerm(change, term));
  const elsewhere = changes.length - shown.length;
  const elsewhereTerm = otherTerm(term);

  if (changes.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Both plans have the same courses and sections.
        {plan.variantOf === base.id && " Open this one to change it."}
      </p>
    );
  }

  return (
    <section className="space-y-1">
      <h3 className="text-sm font-semibold">
        {shown.length === 0 ? `No differences in ${term}` : `${countDifferences(shown.length)} in ${term}`}
      </h3>
      {shown.length > 0 && (
        <ul className="divide-y text-sm">
          {shown.map((change, index) => (
            <li key={index} className="grid grid-cols-2 gap-x-4 gap-y-0.5 py-2">
              <span className="col-span-2 font-medium">{change.courseCode}</span>
              {[base, plan].map((entry) => (
                <div key={entry.id} className="min-w-0 text-muted-foreground">
                  <span className="sr-only">{entry.name}: </span>
                  {describeSide(entry, change, term, coursesByKey)}
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
      {elsewhere > 0 && (
        <p className="text-sm text-muted-foreground">
          {shown.length === 0
            ? `${countDifferences(elsewhere)} in ${elsewhereTerm}. `
            : `${elsewhere} more in ${elsewhereTerm}. `}
          <button
            type="button"
            className="rounded-sm font-medium text-foreground underline underline-offset-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            onClick={() => onShowTerm(elsewhereTerm)}
          >
            Show {elsewhereTerm}
          </button>
        </p>
      )}
    </section>
  );
}

function countDifferences(count: number): string {
  return count === 1 ? "1 difference" : `${count} differences`;
}

function changeAppliesToTerm(change: PlanChange, term: Term): boolean {
  return change.kind === "moved"
    ? courseAppliesToTerm(change.from, term) || courseAppliesToTerm(change.to, term)
    : courseAppliesToTerm(change.sectionCode, term);
}

/** One plan's half of a difference: its sections and when they meet. */
function describeSide(
  plan: Plan,
  change: PlanChange,
  term: Term,
  coursesByKey: Map<string, Course>,
): React.ReactNode {
  const entries = plan.pinned.filter((pinned) => pinned.courseCode === change.courseCode);
  const pinned = entries.find((entry) => courseAppliesToTerm(entry.sectionCode, term));

  if (!pinned) {
    return entries.length > 0 ? `In ${otherTerm(term)} instead` : "Not in this plan";
  }

  const course = coursesByKey.get(pinnedKey(pinned));
  const methods =
    change.kind === "changed"
      ? change.sections.map((section) => section.teachMethod)
      : Object.keys(pinned.chosen).filter((method) => pinned.chosen[method]).sort();

  if (methods.length === 0) {
    return "No sections picked";
  }

  return methods.map((method) => {
    const name = pinned.chosen[method];
    const section = course?.sections.find(
      (entry) => entry.teachMethod === method && entry.name === name,
    );

    return (
      <span key={method} className="block">
        <span className="text-foreground">{name ?? `${method} on Auto`}</span>{" "}
        {section && meetingTimes(section, term)}
      </span>
    );
  });
}

/** "Tue, Thu 10:00-11:00": days that share a time are listed together. */
function meetingTimes(section: Course["sections"][number], term: Term): React.ReactNode {
  const daysByTime = new Map<string, Set<string>>();

  for (const { start, end } of activeMeetingsForTerm(section, term)) {
    const time = `${millisofdayToHHMM(start.millisofday)}-${millisofdayToHHMM(end.millisofday)}`;
    const days = daysByTime.get(time) ?? new Set();

    daysByTime.set(time, days.add(formatDay(start.day)));
  }

  return [...daysByTime].map(([time, days], index) => (
    <React.Fragment key={time}>
      {index > 0 && ", "}
      <span className="inline-block">
        {[...days].join(", ")} {time}
      </span>
    </React.Fragment>
  ));
}

function planPath(plans: readonly Plan[], plan: Plan): string {
  const main = mainPlanOf(plans, plan);

  return main ? `${main.name} / ${plan.name}` : plan.name;
}

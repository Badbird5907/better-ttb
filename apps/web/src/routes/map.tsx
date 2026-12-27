import { usePostHog } from "@posthog/react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import type { DayNumber } from "@better-ttb/shared";
import { formatDay, millisofdayToHHMM } from "@better-ttb/shared";
import { TriangleAlert } from "lucide-react";
import * as React from "react";

import { AppHeader } from "@/components/app-header";
import { MobileNav } from "@/components/app-nav";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BUILDING_INDEX } from "@/lib/buildings";
import { formatMinutes } from "@/lib/candidate-metrics";
import {
  buildDayItinerary,
  daysWithClasses,
  type DayItinerary,
  type ItineraryTransfer,
} from "@/lib/itinerary";
import { TERM_LABELS, isTerm } from "@/lib/term";
import {
  findPlanSelectionIssues,
  planForTerm,
  selectedSectionsFromPlan,
  type Term,
} from "@/lib/timetable";
import { useActivePlan, useCoursesByKey } from "@/lib/use-active-plan";
import { useCatalogForPlan } from "@/lib/use-catalog";
import { cn } from "@/lib/utils";
import { useCatalogStore } from "@/stores/catalog";
import { useTermStore } from "@/stores/term";

const SCHOOL_DAYS: DayNumber[] = [1, 2, 3, 4, 5];

// leaflet is heavy and browser-only: lazy import keeps it in the /map chunk and
// off the server-render path.
const CampusMap = React.lazy(() =>
  import("@/components/map/CampusMap").then((module) => ({ default: module.CampusMap })),
);

export interface MapSearch {
  /** The day to show; falls back to the term's first day with classes. */
  day?: DayNumber;
  /** Accepted from old links only: applied to the app-wide term, then dropped. */
  term?: Term;
}

export const Route = createFileRoute("/map")({
  validateSearch: (search: Record<string, unknown>): MapSearch => {
    const day = parseDay(search.day);

    return {
      ...(day ? { day } : {}),
      ...(isTerm(search.term) ? { term: search.term } : {}),
    };
  },
  head: () => ({ meta: [{ title: "Map · better-ttb" }] }),
  component: MapRoute,
});

function parseDay(value: unknown): DayNumber | null {
  const day = Number(value);

  return day >= 1 && day <= 7 && Number.isInteger(day) ? (day as DayNumber) : null;
}

function MapRoute() {
  const posthog = usePostHog();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const catalogReady = useCatalogStore((state) => state.catalog !== null);
  const activePlan = useActivePlan();
  const term = useTermStore((state) => state.term);
  const setTerm = useTermStore((state) => state.setTerm);
  useCatalogForPlan(activePlan);

  const coursesByKey = useCoursesByKey();
  const selectedSections = React.useMemo(
    () => selectedSectionsFromPlan(activePlan, coursesByKey),
    [activePlan, coursesByKey],
  );
  const planSelectionIssues = React.useMemo(
    () =>
      catalogReady
        ? findPlanSelectionIssues(planForTerm(activePlan, term), coursesByKey)
        : [],
    [activePlan, catalogReady, coursesByKey, term],
  );

  const [hoveredTransferIndex, setHoveredTransferIndex] = React.useState<number | null>(null);

  const linkedTerm = search.term;
  React.useEffect(() => {
    if (linkedTerm) {
      setTerm(linkedTerm);
      void navigate({
        search: ({ term: _applied, ...rest }) => rest,
        replace: true,
      });
    }
  }, [linkedTerm, navigate, setTerm]);

  const daysWithMeetings = React.useMemo(
    () => daysWithClasses(selectedSections, BUILDING_INDEX, term),
    [selectedSections, term],
  );
  // A day picked while looking at one term may be empty in the other, so the
  // pick only holds for the term it was made in.
  const [pickedIn, setPickedIn] = React.useState<Term | null>(null);
  const day =
    search.day !== undefined &&
    (pickedIn === term || daysWithMeetings.includes(search.day))
      ? search.day
      : daysWithMeetings[0] ?? search.day ?? 1;
  // Mon–Fri always shown; weekend tabs appear only when meetings exist there.
  const dayOptions = React.useMemo(() => {
    const days = new Set<DayNumber>(SCHOOL_DAYS);
    daysWithMeetings.forEach((entry) => days.add(entry));
    return [...days].sort((left, right) => left - right);
  }, [daysWithMeetings]);

  const itinerary = React.useMemo(
    () => buildDayItinerary(selectedSections, BUILDING_INDEX, term, day),
    [day, selectedSections, term],
  );

  function setDay(nextDay: DayNumber) {
    posthog.capture("map_day_selected", { day: nextDay, term });
    setPickedIn(term);
    void navigate({ search: { day: nextDay } });
  }

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <AppHeader />
      <h1 className="sr-only">{TERM_LABELS[term]} walking map</h1>

      <div className="border-b px-4 py-2">
        <Tabs value={String(day)} onValueChange={(value) => setDay(Number(value) as DayNumber)}>
          <TabsList>
            {dayOptions.map((option) => (
              <TabsTrigger key={option} value={String(option)}>
                {formatDay(option)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      {planSelectionIssues.length > 0 && (
        <div className="border-b px-4 py-2 text-sm text-amber-700 dark:text-amber-400">
          Some sections you picked are no longer offered, so they aren&apos;t on this map.
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-rows-[minmax(240px,1fr)_auto] pb-16 md:grid-cols-[minmax(0,1fr)_minmax(300px,360px)] md:grid-rows-1 md:pb-0">
        <section className="relative min-h-0">
          <MapCanvas itinerary={itinerary} hoveredTransferIndex={hoveredTransferIndex} />
          {itinerary.unknownLocations.length > 0 && (
            <div className="absolute bottom-3 left-3 z-[500] max-w-xs rounded-md border bg-background/95 p-2 text-xs shadow-sm">
              <p className="font-medium">No location for:</p>
              <p className="text-muted-foreground">
                {itinerary.unknownLocations
                  .map((entry) => `${entry.courseCode} ${entry.sectionName} (${entry.buildingCode})`)
                  .join(", ")}
              </p>
            </div>
          )}
        </section>

        <WalkPanel
          itinerary={itinerary}
          hoveredTransferIndex={hoveredTransferIndex}
          onHoverTransfer={setHoveredTransferIndex}
        />
      </div>

      <MobileNav />
    </main>
  );
}

function MapCanvas({
  itinerary,
  hoveredTransferIndex,
}: {
  itinerary: DayItinerary;
  hoveredTransferIndex: number | null;
}) {
  const [mounted, setMounted] = React.useState(false);

  // Render nothing during SSR / first paint; leaflet needs a real DOM + window.
  React.useEffect(() => setMounted(true), []);

  if (!mounted) {
    return <div className="h-full w-full bg-background" />;
  }

  // Isolated, because Leaflet's z-indexes go above our menus and dialogs.
  return (
    <React.Suspense fallback={<div className="h-full w-full bg-background" />}>
      <div className="relative isolate h-full w-full bg-background">
        <CampusMap itinerary={itinerary} hoveredTransferIndex={hoveredTransferIndex} />
        {itinerary.markers.length === 0 && (
          <div className="pointer-events-none absolute inset-0 z-[500] flex items-center justify-center">
            <div className="rounded-md border bg-background/95 px-4 py-3 text-center text-sm text-muted-foreground shadow-sm">
              No in-person classes on this day
            </div>
          </div>
        )}
      </div>
    </React.Suspense>
  );
}

function WalkPanel({
  itinerary,
  hoveredTransferIndex,
  onHoverTransfer,
}: {
  itinerary: DayItinerary;
  hoveredTransferIndex: number | null;
  onHoverTransfer: (index: number | null) => void;
}) {
  return (
    <aside className="min-h-0 overflow-y-auto border-t bg-background md:border-t-0 md:border-l">
      <div className="sticky top-0 z-10 bg-background px-4 pt-5 pb-2">
        <h2 className="text-sm font-semibold">{formatDay(itinerary.day)} walks</h2>
        <p className="text-xs text-muted-foreground">
          {itinerary.markers.length} {itinerary.markers.length === 1 ? "stop" : "stops"} ·{" "}
          {Math.round(itinerary.totalWalkMinutes)} min on foot
        </p>
      </div>

      {itinerary.transfers.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-muted-foreground">
          No walks between buildings on this day.
        </p>
      ) : (
        <div className="divide-y">
          {itinerary.transfers.map((transfer, index) => (
            <TransferRow
              key={`${transfer.from.key}-${transfer.to.key}-${index}`}
              transfer={transfer}
              isHovered={hoveredTransferIndex === index}
              onMouseEnter={() => onHoverTransfer(index)}
              onMouseLeave={() => onHoverTransfer(null)}
              onFocus={() => onHoverTransfer(index)}
              onBlur={() => onHoverTransfer(null)}
            />
          ))}
        </div>
      )}

      <p className="border-t px-4 py-3 text-[11px] text-muted-foreground">
        Walking routes © OSRM/OpenStreetMap
      </p>
    </aside>
  );
}

function TransferRow({
  transfer,
  isHovered,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
}: {
  transfer: ItineraryTransfer;
  isHovered: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onFocus: () => void;
  onBlur: () => void;
}) {
  const tight = transfer.severity === "tight";
  const warn = transfer.severity === "warn";

  return (
    <div
      tabIndex={0}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onFocus={onFocus}
      onBlur={onBlur}
      className={cn(
        "px-4 py-3 text-sm outline-none transition-colors hover:bg-muted/50",
        "focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset",
        isHovered && "bg-muted/50",
      )}
    >
      <p>
        <span className="font-medium">{transfer.from.buildingCode}</span>{" "}
        <span className="text-muted-foreground">
          {transfer.from.courseCode} {transfer.from.sectionName}, ends{" "}
          {millisofdayToHHMM(transfer.from.endMillis)}
        </span>
      </p>
      <p>
        <span className="font-medium">{transfer.to.buildingCode}</span>{" "}
        <span className="text-muted-foreground">
          {transfer.to.courseCode} {transfer.to.sectionName}, starts{" "}
          {millisofdayToHHMM(transfer.to.startMillis)}
        </span>
      </p>
      <p
        className={cn(
          "mt-1.5 flex items-center gap-1.5 text-xs",
          tight && "font-medium text-destructive",
          warn && "font-medium text-amber-700 dark:text-amber-400",
          !tight && !warn && "text-muted-foreground",
        )}
      >
        {(tight || warn) && <TriangleAlert className="size-3.5" aria-hidden="true" />}
        {transfer.gapMin < 0
          ? "These classes overlap"
          : `${Math.round(transfer.walkMin)} min walk, ${
              Math.round(transfer.gapMin) === 0
                ? // Back-to-back listed times still leave the 10-min UofT grace window.
                  `${formatMinutes(transfer.graceGapMin)} break (UofT time)`
                : `${formatMinutes(transfer.gapMin)} break`
            }${tight ? " · won't make it" : ""}`}
        {warn && " · tight"}
      </p>
    </div>
  );
}

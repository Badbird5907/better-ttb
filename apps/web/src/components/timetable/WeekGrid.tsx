import * as React from "react";
import type { DayNumber } from "@better-ttb/shared";
import { formatDay, millisofdayToHHMM, visitWalks } from "@better-ttb/shared";
import { Footprints } from "lucide-react";

import { cn } from "@/lib/utils";
import type { TimetableBlock } from "@/lib/timetable";
import { lookupWalkSeconds } from "@/lib/walk-matrix";

export interface BlockedWindow {
  day: DayNumber;
  startMillis: number;
  endMillis: number;
}

interface WeekGridProps {
  blocks: TimetableBlock[];
  blockedWindows?: BlockedWindow[];
  blockoutEnabled?: boolean;
  compact?: boolean;
  /** Show day names and hours when the compact grid is read on its own. */
  labelled?: boolean;
  changedSectionKeys?: ReadonlySet<string> | undefined;
  /** Blocks of another grid this one should line up with. */
  alignWith?: readonly TimetableBlock[];
  /** Sections drawn in grey, conflicts included, so the others stand out. */
  mutedSectionKeys?: ReadonlySet<string>;
  className?: string;
  highlightSectionKey?: string | null;
  onBlockAltAction?: (block: TimetableBlock) => void;
  onBlockClick?: (block: TimetableBlock) => void;
  onPaintCell?: (day: DayNumber, startMillis: number, endMillis: number) => void;
}

interface LaidOutBlock extends TimetableBlock {
  lane: number;
  laneCount: number;
}

interface WalkConnector {
  id: string;
  day: DayNumber;
  boundaryMillis: number;
  fromCode: string;
  toCode: string;
  minutes: number;
}

const CELL_MILLIS = 30 * 60 * 1000;
const HOUR_MILLIS = 60 * 60 * 1000;
const DEFAULT_START = hoursToMillis(8);
const DEFAULT_END = hoursToMillis(22);
const DAY_NUMBERS = [1, 2, 3, 4, 5, 6, 7] as const;

export function WeekGrid({
  blocks,
  blockedWindows = [],
  blockoutEnabled = false,
  compact = false,
  labelled = false,
  changedSectionKeys,
  alignWith,
  mutedSectionKeys,
  className,
  highlightSectionKey = null,
  onBlockAltAction,
  onBlockClick,
  onPaintCell,
}: WeekGridProps) {
  const [hoveredCourseKey, setHoveredCourseKey] = React.useState<string | null>(null);
  const [pulsedKeys, setPulsedKeys] = React.useState<Set<string>>(() => new Set());
  const paintingRef = React.useRef(false);
  const longPressTimerRef = React.useRef<number | null>(null);
  const longPressStartRef = React.useRef<{ x: number; y: number } | null>(null);
  const swallowClickRef = React.useRef(false);
  const laidOutBlocks = React.useMemo(() => layoutBlocks(blocks), [blocks]);
  const walkConnectors = React.useMemo(
    () => (compact ? [] : buildWalkConnectors(laidOutBlocks)),
    [compact, laidOutBlocks],
  );
  const framedBlocks = React.useMemo(
    () => (alignWith ? [...blocks, ...alignWith] : blocks),
    [alignWith, blocks],
  );
  const days = React.useMemo(
    () => visibleDays(framedBlocks, blockedWindows),
    [blockedWindows, framedBlocks],
  );
  const { startMillis, endMillis } = React.useMemo(
    () => visibleTimeBounds(framedBlocks, blockedWindows, compact && labelled),
    [blockedWindows, framedBlocks, compact, labelled],
  );
  const rowHeight = compact ? 18 : 56;
  const height = ((endMillis - startMillis) / HOUR_MILLIS) * rowHeight;
  // Compact thumbnails must never overflow their card: use zero-min fluid columns
  // (no fixed time axis) so every weekday fits within the available width.
  const gridTemplateColumns = compact
    ? `repeat(${days.length}, minmax(0, 1fr))`
    : `56px repeat(${days.length}, minmax(128px, 1fr))`;
  const compactAxis = compact && labelled;
  const fluidGridTemplateColumns = compactAxis
    ? `36px ${gridTemplateColumns}`
    : compact
    ? gridTemplateColumns
    : `56px repeat(${days.length}, minmax(0, 1fr))`;
  // Non-compact grids can be wider than a phone; allow horizontal scrolling with
  // a sensible minimum so day columns keep a usable width instead of collapsing.
  const minWidth = compact ? undefined : `${56 + days.length * 128}px`;
  const hours = React.useMemo(
    () => buildHourTicks(startMillis, endMillis),
    [endMillis, startMillis],
  );
  const cells = React.useMemo(
    () => buildPaintCells(startMillis, endMillis),
    [endMillis, startMillis],
  );

  React.useEffect(() => {
    if (!blockoutEnabled) {
      paintingRef.current = false;
      return;
    }

    function stopPainting() {
      paintingRef.current = false;
    }

    window.addEventListener("pointerup", stopPainting);
    return () => window.removeEventListener("pointerup", stopPainting);
  }, [blockoutEnabled]);

  React.useEffect(
    () => () => {
      cancelLongPress();
    },
    [],
  );

  function paintCell(day: DayNumber, start: number, end: number) {
    if (!blockoutEnabled || !onPaintCell) {
      return;
    }

    onPaintCell(day, start, end);
  }

  function startLongPress(block: TimetableBlock, event: React.PointerEvent) {
    if (!onBlockAltAction || event.pointerType === "mouse") {
      return;
    }

    cancelLongPress();
    longPressStartRef.current = { x: event.clientX, y: event.clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      longPressStartRef.current = null;
      swallowClickRef.current = true;
      onBlockAltAction(block);
    }, 500);
  }

  function moveLongPress(event: React.PointerEvent) {
    const start = longPressStartRef.current;

    if (!start) {
      return;
    }

    if (
      Math.abs(event.clientX - start.x) > 10 ||
      Math.abs(event.clientY - start.y) > 10
    ) {
      cancelLongPress();
    }
  }

  function cancelLongPress() {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }

    longPressStartRef.current = null;
  }

  return (
    <div
      className={cn(
        // `isolate` keeps the grid's internal z-indexed blocks from escaping to
        // paint over sticky ancestors (e.g. the Generate panel header).
        "isolate rounded-md border bg-background",
        compact ? "overflow-hidden rounded-sm text-[8px]" : "overflow-x-auto md:overflow-x-visible",
        className,
      )}
      style={
        {
          "--week-grid-columns": compactAxis ? fluidGridTemplateColumns : gridTemplateColumns,
          "--week-grid-fluid-columns": fluidGridTemplateColumns,
          "--week-grid-min-width": minWidth,
        } as React.CSSProperties
      }
    >
      <div className={cn(!compact && "min-w-[var(--week-grid-min-width)] md:min-w-0")}>
        <div
          className="grid border-b [grid-template-columns:var(--week-grid-columns)] md:[grid-template-columns:var(--week-grid-fluid-columns)]"
        >
          {!compact && <div className="sticky left-0 z-40 bg-background" />}
          {compactAxis && <div />}
          {days.map((day) => (
            <div
              key={day}
              className={cn(
                "border-l px-2 py-2 text-center text-xs font-medium text-muted-foreground",
                compact && "border-l-0 px-0 py-0.5 text-[7px] leading-none",
                compactAxis && "py-1 text-[10px]",
              )}
            >
              {compact && !labelled ? formatDay(day).charAt(0) : formatDay(day)}
            </div>
          ))}
        </div>

      <div
        className="grid [grid-template-columns:var(--week-grid-columns)] md:[grid-template-columns:var(--week-grid-fluid-columns)]"
        style={{
          gridTemplateRows: `${height}px`,
        }}
      >
        {!compact && (
          <div className="relative sticky left-0 z-40 bg-background" style={{ height }}>
            {hours.map((hour) => (
              <div
                key={hour}
                className={cn(
                  "absolute right-1.5 text-[10px] text-muted-foreground",
                  // The first label would otherwise be cut off by the day row.
                  hour === startMillis ? "translate-y-0.5" : "-translate-y-2",
                )}
                style={{ top: percent(hour, startMillis, endMillis) }}
              >
                {formatHour12(hour)}
              </div>
            ))}
          </div>
        )}

        {compactAxis && (
          <div className="relative" style={{ height }}>
            {hours
              .filter((hour) => hour % (2 * HOUR_MILLIS) === 0)
              .map((hour) => (
                <div
                  key={hour}
                  className={cn(
                    "absolute right-1 text-[10px] leading-none tabular-nums text-muted-foreground",
                    hour === startMillis
                      ? "translate-y-0.5"
                      : hour === endMillis
                        ? "-translate-y-full"
                        : "-translate-y-1/2",
                  )}
                  style={{ top: percent(hour, startMillis, endMillis) }}
                >
                  {millisofdayToHHMM(hour)}
                </div>
              ))}
          </div>
        )}

        {days.map((day) => {
          const dayBlocks = laidOutBlocks.filter((block) => block.day === day);
          const dayBlocked = blockedWindows.filter((window) => window.day === day);
          const dayWalkConnectors = walkConnectors.filter((connector) => connector.day === day);

          return (
            <div
              key={day}
              className="relative border-l bg-background"
              style={{ height }}
            >
              {hours.map((hour) => (
                <div
                  key={hour}
                  className="absolute inset-x-0 border-t border-border/70"
                  style={{ top: percent(hour, startMillis, endMillis) }}
                />
              ))}
              {!compact &&
                cells.map((cellStart) => {
                  const cellEnd = cellStart + CELL_MILLIS;

                  return (
                    <button
                      key={cellStart}
                      type="button"
                      aria-label={`Block ${formatDay(day)} ${millisofdayToHHMM(cellStart)}`}
                      className={cn(
                        "absolute inset-x-0 z-10 cursor-crosshair opacity-0",
                        blockoutEnabled && "opacity-100",
                      )}
                      style={{
                        top: percent(cellStart, startMillis, endMillis),
                        height: percent(CELL_MILLIS, 0, endMillis - startMillis),
                      }}
                      disabled={!blockoutEnabled}
                      onPointerDown={(event) => {
                        event.preventDefault();
                        paintingRef.current = true;
                        paintCell(day, cellStart, cellEnd);
                      }}
                      onPointerEnter={() => {
                        if (paintingRef.current) {
                          paintCell(day, cellStart, cellEnd);
                        }
                      }}
                    />
                  );
                })}
              {dayBlocked.map((window, index) => (
                <div
                  key={`${window.day}-${window.startMillis}-${window.endMillis}-${index}`}
                  className="pointer-events-none absolute inset-x-1 z-20 rounded-sm border border-amber-500/40 bg-[repeating-linear-gradient(135deg,rgba(245,158,11,0.2),rgba(245,158,11,0.2)_4px,rgba(245,158,11,0.05)_4px,rgba(245,158,11,0.05)_8px)]"
                  style={{
                    top: percent(window.startMillis, startMillis, endMillis),
                    height: percent(
                      window.endMillis - window.startMillis,
                      0,
                      endMillis - startMillis,
                    ),
                  }}
                />
              ))}
              {dayBlocks.map((block) => {
                const faded =
                  !block.draft &&
                  hoveredCourseKey !== null &&
                  hoveredCourseKey !== block.courseKey;
                const pulsed = pulsedKeys.has(block.sectionKey);
                const highlighted =
                  !block.draft &&
                  highlightSectionKey !== null &&
                  block.sectionKey === highlightSectionKey;
                const muted = mutedSectionKeys?.has(block.sectionKey) ?? false;
                const changed = changedSectionKeys?.has(block.sectionKey);
                const left = `${(block.lane / block.laneCount) * 100}%`;
                const width = `${100 / block.laneCount}%`;
                const optionCount = block.draftOptions?.length ?? 0;

                return (
                  <button
                    key={block.id}
                    type="button"
                    tabIndex={onBlockClick ? undefined : -1}
                    className={cn(
                      "absolute z-30 overflow-hidden rounded-md border p-2 text-left text-white transition-opacity",
                      "focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
                      block.conflict && !muted && "border-red-600 ring-1 ring-red-600",
                      !block.conflict && block.disallowed && "opacity-60 saturate-50 ring-1 ring-slate-500",
                      block.draft &&
                        "cursor-pointer border-2 border-dashed border-white/80 p-1 opacity-80 hover:opacity-100",
                      highlighted && "ring-2 ring-white/70",
                      pulsed && "animate-pulse border-red-500 ring-2 ring-red-500",
                      faded && "opacity-35",
                      compact && "rounded-sm border p-0.5 shadow-none",
                      changed && "border-2 border-dashed",
                      muted && "text-foreground/70",
                    )}
                    style={{
                      top: percent(block.startMillis, startMillis, endMillis),
                      height: percent(
                        block.endMillis - block.startMillis,
                        0,
                        endMillis - startMillis,
                      ),
                      left,
                      width,
                      backgroundColor: muted
                        ? "var(--muted)"
                        : block.draft
                        ? colorWithAlpha(block.color, 0.55)
                        : block.color,
                      borderColor: muted
                        ? "var(--border)"
                        : pulsed
                        ? "#ef4444"
                        : block.conflict
                        ? "#dc2626"
                        : block.draft || changed
                          ? "rgba(255,255,255,0.8)"
                          : block.disallowed
                          ? "#64748b"
                          : "rgba(255,255,255,0.12)",
                      touchAction: "manipulation",
                    }}
                    title={
                      block.draft
                        ? optionCount > 1
                          ? `${block.courseCode}: ${(block.draftOptions ?? []).join(", ")}`
                          : `${block.courseCode} ${block.sectionName} · ${block.room}`
                        : undefined
                    }
                    onClick={(event) => {
                      if (swallowClickRef.current) {
                        event.preventDefault();
                        event.stopPropagation();
                        swallowClickRef.current = false;
                        return;
                      }

                      onBlockClick?.(block);
                    }}
                    onContextMenu={(event) => {
                      if (!onBlockAltAction) {
                        return;
                      }

                      event.preventDefault();
                      if (swallowClickRef.current) {
                        return;
                      }

                      cancelLongPress();
                      onBlockAltAction(block);
                    }}
                    onFocus={() => {
                      if (block.draft) {
                        setPulsedKeys(new Set(block.draftInvalidatesSectionKeys ?? []));
                      }
                    }}
                    onBlur={() => {
                      if (block.draft) {
                        setPulsedKeys(new Set());
                      }
                    }}
                    onMouseEnter={() => {
                      if (block.draft) {
                        setPulsedKeys(new Set(block.draftInvalidatesSectionKeys ?? []));
                        return;
                      }

                      setHoveredCourseKey(block.courseKey);
                    }}
                    onMouseLeave={() => {
                      if (block.draft) {
                        setPulsedKeys(new Set());
                        return;
                      }

                      setHoveredCourseKey(null);
                    }}
                    onPointerDown={(event) => startLongPress(block, event)}
                    onPointerMove={moveLongPress}
                    onPointerUp={cancelLongPress}
                    onPointerLeave={cancelLongPress}
                    onPointerCancel={cancelLongPress}
                  >
                    {changed && <span className="sr-only">Changed section. </span>}
                    {compact ? (
                      <span
                        className={cn(
                          "block truncate font-semibold leading-none",
                          // Part of a course code says more than an ellipsis.
                          labelled && "text-clip",
                        )}
                      >
                        {block.courseCode.replace(/[HY][135]$/, "")}
                      </span>
                    ) : block.draft ? (
                      // Drafts keep to two centered lines so short rows never
                      // clip text; the room lives in the title tooltip and the
                      // slot picker instead.
                      <span className="flex h-full min-h-0 flex-col justify-center gap-0.5">
                        <span className="truncate text-xs font-semibold leading-tight">
                          {block.courseCode}
                        </span>
                        <span className="truncate text-[11px] leading-tight">
                          {optionCount > 1 ? `+${optionCount} options` : block.sectionName}
                        </span>
                      </span>
                    ) : (
                      <span className="flex h-full min-h-0 flex-col gap-0.5">
                        <span className="truncate text-xs font-semibold leading-tight">
                          {block.courseCode}
                        </span>
                        <span className="truncate text-[11px] leading-tight">
                          {block.sectionName}
                        </span>
                        <span className="truncate text-[10px] leading-tight text-white/85">
                          {block.room}
                        </span>
                      </span>
                    )}
                    {!compact && block.waitlisted && (
                      <span
                        className="absolute bottom-1 right-1 rounded-sm bg-white/25 px-1 text-[9px] font-semibold leading-tight tracking-wide"
                        title="Waitlist"
                      >
                        WL
                      </span>
                    )}
                  </button>
                );
              })}
              {dayWalkConnectors.map((connector) => (
                <div
                  key={connector.id}
                  className="pointer-events-none absolute left-1/2 z-50 -translate-x-1/2 -translate-y-1/2"
                  style={{ top: percent(connector.boundaryMillis, startMillis, endMillis) }}
                >
                  <div
                    className={cn(
                      "pointer-events-auto flex items-center gap-1 whitespace-nowrap rounded-full border border-white/20 bg-neutral-900/95 px-1.5 py-0.5 text-[10px] font-semibold leading-none tabular-nums shadow-md dark:border-white/15 dark:bg-neutral-950/95",
                      walkConnectorTone(connector.minutes),
                    )}
                    title={`Walk ${connector.fromCode} -> ${connector.toCode}, ~${connector.minutes} min`}
                  >
                    <Footprints className="size-3 shrink-0" aria-hidden="true" />
                    <span>{connector.minutes} min</span>
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </div>
      </div>
    </div>
  );
}

function buildWalkConnectors(blocks: readonly TimetableBlock[]): WalkConnector[] {
  return DAY_NUMBERS.flatMap((day) =>
    buildDayWalkConnectors(blocks.filter((block) => block.day === day)),
  );
}

function buildDayWalkConnectors(blocks: readonly TimetableBlock[]): WalkConnector[] {
  // Draft alternative blocks carry only their first option's building, so a
  // connector against them could show a misleading walk time; skip them and
  // let the slot picker present accurate per-option walk times instead.
  const sorted = blocks.filter((block) => !block.draft).sort(
    (left, right) =>
      left.startMillis - right.startMillis ||
      left.endMillis - right.endMillis ||
      left.id.localeCompare(right.id),
  );
  const connectors: WalkConnector[] = [];

  visitWalks(sorted, (block) => block.alternateWeeks, (previous, next) => {
    if (previous.endMillis !== next.startMillis) return 0;

    const fromCode = previous.buildingCode.trim();
    const toCode = next.buildingCode.trim();

    if (!fromCode || !toCode) {
      return 0;
    }

    const walkSeconds = lookupWalkSeconds(fromCode, toCode);

    if (walkSeconds === null || walkSeconds === 0) {
      return 0;
    }

    // Only one label fits at a boundary. Show the longer of alternate walks.
    const existing = sorted.some((block) => block.alternateWeeks)
      ? connectors.findIndex((item) => item.boundaryMillis === next.startMillis) : -1;
    const minutes = Math.ceil(walkSeconds / 60);
    if (existing >= 0 && connectors[existing]!.minutes >= minutes) return 0;
    if (existing >= 0) connectors.splice(existing, 1);
    connectors.push({
      id: `${previous.id}->${next.id}`,
      day: next.day,
      boundaryMillis: next.startMillis,
      fromCode,
      toCode,
      minutes,
    });
    return minutes;
  }, (block) => block.endMillis);

  return connectors;
}

export function walkConnectorTone(minutes: number): string {
  if (minutes >= 10) {
    return "text-red-400";
  }

  if (minutes >= 7) {
    return "text-amber-400";
  }

  return "text-white";
}

function colorWithAlpha(color: string, alpha: number): string {
  const match = color.match(/^#([0-9a-f]{6})$/i);

  if (!match?.[1]) {
    return color;
  }

  const value = match[1];
  const red = Number.parseInt(value.slice(0, 2), 16);
  const green = Number.parseInt(value.slice(2, 4), 16);
  const blue = Number.parseInt(value.slice(4, 6), 16);

  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function layoutBlocks(blocks: readonly TimetableBlock[]): LaidOutBlock[] {
  return DAY_NUMBERS.flatMap((day) => layoutDayBlocks(blocks.filter((block) => block.day === day)));
}

function layoutDayBlocks(blocks: readonly TimetableBlock[]): LaidOutBlock[] {
  const sorted = [...blocks].sort(
    (left, right) =>
      left.startMillis - right.startMillis ||
      left.endMillis - right.endMillis ||
      left.id.localeCompare(right.id),
  );
  const result: LaidOutBlock[] = [];
  let cluster: TimetableBlock[] = [];
  let clusterEnd = -1;

  function flushCluster() {
    if (cluster.length === 0) {
      return;
    }

    result.push(...assignLanes(cluster));
    cluster = [];
    clusterEnd = -1;
  }

  sorted.forEach((block) => {
    if (cluster.length > 0 && block.startMillis >= clusterEnd) {
      flushCluster();
    }

    cluster.push(block);
    clusterEnd = Math.max(clusterEnd, block.endMillis);
  });

  flushCluster();
  return result;
}

function assignLanes(cluster: readonly TimetableBlock[]): LaidOutBlock[] {
  const laneEnds: number[] = [];
  const assigned = cluster.map((block) => {
    const lane = laneEnds.findIndex((end) => end <= block.startMillis);
    const laneIndex = lane === -1 ? laneEnds.length : lane;
    laneEnds[laneIndex] = block.endMillis;

    return { block, lane: laneIndex };
  });
  const laneCount = Math.max(1, laneEnds.length);

  return assigned.map(({ block, lane }) => ({
    ...block,
    lane,
    laneCount,
  }));
}

function visibleDays(
  blocks: readonly TimetableBlock[],
  blockedWindows: readonly BlockedWindow[],
): DayNumber[] {
  const days = new Set<DayNumber>([1, 2, 3, 4, 5]);

  blocks.forEach((block) => {
    if (block.day > 5) {
      days.add(block.day);
    }
  });
  blockedWindows.forEach((window) => {
    if (window.day > 5) {
      days.add(window.day);
    }
  });

  return DAY_NUMBERS.filter((day) => days.has(day));
}

function visibleTimeBounds(
  blocks: readonly TimetableBlock[],
  blockedWindows: readonly BlockedWindow[],
  fit: boolean,
): { startMillis: number; endMillis: number } {
  const starts = [
    ...blocks.map((block) => block.startMillis),
    ...blockedWindows.map((window) => window.startMillis),
  ];
  const ends = [
    ...blocks.map((block) => block.endMillis),
    ...blockedWindows.map((window) => window.endMillis),
  ];
  if (!fit || !starts.length) {
    starts.push(DEFAULT_START);
    ends.push(DEFAULT_END);
  }
  const minStart = Math.min(...starts);
  const maxEnd = Math.max(...ends);

  return {
    startMillis: Math.max(0, Math.floor(minStart / HOUR_MILLIS) * HOUR_MILLIS),
    endMillis: Math.min(24 * HOUR_MILLIS, Math.ceil(maxEnd / HOUR_MILLIS) * HOUR_MILLIS),
  };
}

function buildHourTicks(startMillis: number, endMillis: number): number[] {
  const ticks: number[] = [];

  for (let tick = startMillis; tick <= endMillis; tick += HOUR_MILLIS) {
    ticks.push(tick);
  }

  return ticks;
}

function buildPaintCells(startMillis: number, endMillis: number): number[] {
  const cells: number[] = [];

  for (let tick = startMillis; tick < endMillis; tick += CELL_MILLIS) {
    cells.push(tick);
  }

  return cells;
}

function hoursToMillis(hour: number): number {
  return hour * HOUR_MILLIS;
}

/** Formats an on-the-hour millisofday value as a 12-hour label (e.g. "8 AM"). */
function formatHour12(millisofday: number): string {
  const hour24 = Math.floor(millisofday / HOUR_MILLIS);
  const period = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12} ${period}`;
}

function percent(value: number, start: number, end: number): string {
  if (end <= start) {
    return "0%";
  }

  return `${((value - start) / (end - start)) * 100}%`;
}

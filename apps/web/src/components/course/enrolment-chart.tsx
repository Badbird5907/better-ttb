import * as React from "react";
import { dayNumber, type HistoryPoint } from "@/lib/course-history";

const dateFormat = new Intl.DateTimeFormat("en-CA", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
export const shortDate = (day: string) => dateFormat.format(new Date(day));
export const formatCount = (count: number) => count.toLocaleString("en-CA");

function readout(point: HistoryPoint) {
  if (point.enrolled === null) return `${formatCount(point.combined!)} incl. waitlist`;
  const queue = point.waitlist ? ` · ${formatCount(point.waitlist)} waiting` : "";
  return `${formatCount(point.enrolled)} enrolled${queue}`;
}

function geometry(points: HistoryPoint[]) {
  const dates = points.map((p) => dayNumber(p.day));
  const counts = points.map((p) => p.enrolled ?? p.combined!);
  const min = Math.min(...counts);
  const max = Math.max(...counts);
  const spread = Math.max(max - min, max * 0.05, 2);
  const unit = Math.max(1, 10 ** Math.floor(Math.log10(spread / 3)));
  const step = Math.ceil(spread / (unit * 2)) * unit;
  const bottom = Math.max(0, Math.floor((min - step * 0.15) / unit) * unit);
  const top = bottom + Math.max(2, Math.ceil((max - bottom) / step)) * step;
  const ticks = Array.from(
    { length: Math.round((top - bottom) / step) + 1 },
    (_, i) => bottom + i * step,
  );
  const y = (count: number) => (100 * (top - count)) / (top - bottom);
  const span = dates.at(-1)! - dates[0]!;
  const coords = dates.map((date, i) => ({
    x: (100 * (date - dates[0]!)) / span,
    y: y(counts[i]!),
  }));
  const lines: { combined: boolean; path: string; start: number; end: number }[] = [];
  for (const [i, point] of points.entries()) {
    const { x, y } = coords[i]!;
    const combined = point.enrolled === null;
    const last = lines.at(-1);
    if (!last || last.combined !== combined) {
      lines.push({ combined, path: `M${x} ${y}`, start: x, end: x });
    } else {
      last.path += ` L${x} ${y}`;
      last.end = x;
    }
  }
  return { coords, lines, ticks, y };
}

export function EnrolmentChart({ points }: { points: HistoryPoint[] }) {
  const gradient = React.useId();
  const [active, setActive] = React.useState<number | null>(null);
  const plot = React.useMemo(() => (points.length > 1 ? geometry(points) : null), [points]);
  if (!plot) {
    const point = points[0];
    return (
      <p className="text-sm text-muted-foreground">
        {point
          ? `${shortDate(point.day)} · ${readout(point)}. One observation so far.`
          : "No observations during this term."}
      </p>
    );
  }

  const index = active ?? points.length - 1;
  const current = points[index]!;
  const marker = plot.coords[index]!;
  const description = `${shortDate(current.day)} · ${readout(current)}`;
  const showPoint = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (100 * (event.clientX - rect.left)) / rect.width;
    const closest = plot.coords.reduce(
      (best, p, i) => (Math.abs(p.x - x) < Math.abs(plot.coords[best]!.x - x) ? i : best),
      0,
    );
    setActive(closest);
  };

  return (
    <div className="space-y-2 text-xs tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
          {plot.lines.some((l) => !l.combined) && (
            <span className="flex items-center gap-1.5">
              <span className="w-4 border-t-2 border-blue-600 dark:border-blue-400" />
              Enrolled
            </span>
          )}
          {plot.lines.some((l) => l.combined) && (
            <span className="flex items-center gap-1.5">
              <span className="w-4 border-t-2 border-dashed border-muted-foreground" />
              Incl. waitlist
            </span>
          )}
        </div>
        <span className="font-medium">{description}</span>
      </div>
      <div className="pt-3 pr-1 pb-6 pl-11">
        <div
          className="relative h-32 touch-pan-y cursor-crosshair rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
          role="slider"
          tabIndex={0}
          aria-label="Enrolment by date"
          aria-valuemin={1}
          aria-valuemax={points.length}
          aria-valuenow={index + 1}
          aria-valuetext={description}
          onPointerMove={showPoint}
          onPointerDown={showPoint}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse") setActive(null);
          }}
          onBlur={() => setActive(null)}
          onKeyDown={(e) => {
            let next = index;
            switch (e.key) {
              case "ArrowLeft":
              case "ArrowDown":
                next--;
                break;
              case "ArrowRight":
              case "ArrowUp":
                next++;
                break;
              case "Home":
                next = 0;
                break;
              case "End":
                next = points.length - 1;
                break;
              default:
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            setActive(Math.max(0, Math.min(points.length - 1, next)));
          }}
        >
          {plot.ticks.map((tick) => (
            <div
              key={tick}
              className="absolute inset-x-0 border-t border-border"
              style={{ top: plot.y(tick) + "%" }}
            >
              <span className="absolute right-full -translate-y-1/2 pr-2 text-muted-foreground">
                {formatCount(tick)}
              </span>
            </div>
          ))}
          <svg
            aria-hidden
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full overflow-visible text-blue-600 dark:text-blue-400"
          >
            <defs>
              <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="currentColor" stopOpacity=".15" />
                <stop offset="1" stopColor="currentColor" stopOpacity=".015" />
              </linearGradient>
            </defs>
            {plot.lines.map(({ combined, path, start, end }) => (
              <g key={start} className={combined ? "text-muted-foreground" : undefined}>
                {!combined && (
                  <path d={path + ` L${end} 100 L${start} 100 Z`} fill={`url(#${gradient})`} />
                )}
                <path
                  d={path}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                  strokeDasharray={combined ? "4 4" : undefined}
                  strokeLinejoin="round"
                />
              </g>
            ))}
          </svg>
          {plot.coords.map(
            (p, i) =>
              (i === 0 ||
                i === points.length - 1 ||
                (points[i - 1]?.enrolled === null) !== (points[i]!.enrolled === null) ||
                (points[i + 1]?.enrolled === null) !== (points[i]!.enrolled === null)) && (
                <span
                  key={i}
                  className={`absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ${points[i]!.enrolled === null ? "bg-muted-foreground" : "bg-blue-600 dark:bg-blue-400"}`}
                  style={{ left: p.x + "%", top: p.y + "%" }}
                />
              ),
          )}
          {active !== null && (
            <div
              className="absolute inset-y-0 border-l border-dashed border-muted-foreground"
              style={{ left: marker.x + "%" }}
            />
          )}
          <div
            className={`absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background ${current.enrolled === null ? "bg-muted-foreground" : "bg-blue-600 dark:bg-blue-400"}`}
            style={{ left: marker.x + "%", top: marker.y + "%" }}
          />
          <div className="absolute inset-x-0 top-full mt-2 flex justify-between text-muted-foreground">
            <span>{shortDate(points[0]!.day)}</span>
            {points.length > 4 && (
              <span>
                {shortDate(
                  new Date(
                    (Date.parse(points[0]!.day) + Date.parse(points.at(-1)!.day)) / 2,
                  ).toISOString(),
                )}
              </span>
            )}
            <span>{shortDate(points.at(-1)!.day)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

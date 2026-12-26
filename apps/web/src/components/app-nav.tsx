import { Link } from "@tanstack/react-router";
import { CalendarDays, Layers, ListChecks, MapIcon, Network } from "lucide-react";
import * as React from "react";

import { cn } from "@/lib/utils";

type NavPath = "/" | "/timetable" | "/map" | "/tree" | "/degree";

interface NavEntry {
  to: NavPath;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ENTRIES: NavEntry[] = [
  { to: "/", label: "Build", icon: Layers },
  { to: "/timetable", label: "Timetable", icon: CalendarDays },
  { to: "/map", label: "Map", icon: MapIcon },
  { to: "/tree", label: "Prereqs", icon: Network },
  { to: "/degree", label: "Degree", icon: ListChecks },
];

// Desktop nav: plain links, with the current page underlined on the header's
// bottom edge. Build matches exactly so the other pages don't keep it lit.
export function AppNav() {
  return (
    <nav aria-label="Pages" className="hidden h-full items-center md:flex">
      {NAV_ENTRIES.map(({ to, label }) => (
        <Link
          key={to}
          to={to}
          activeOptions={{ exact: to === "/" }}
          activeProps={{ className: "text-foreground after:bg-foreground" }}
          inactiveProps={{ className: "text-muted-foreground hover:text-foreground" }}
          className="relative flex h-full items-center px-2 text-sm font-medium outline-none transition-colors after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset lg:px-3 lg:after:inset-x-3"
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

// Fixed bottom tab bar for phones. Sits above content (callers add pb-16 md:pb-0
// on their scroll container) and respects the iOS home-indicator safe area.
export function MobileNav() {
  return (
    <nav aria-label="Pages" className="fixed inset-x-0 bottom-0 z-40 border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden">
      <div className="flex">
        {NAV_ENTRIES.map(({ to, label, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            activeOptions={{ exact: to === "/" }}
            className="relative flex flex-1 flex-col items-center gap-0.5 py-2 text-muted-foreground transition-colors"
            activeProps={{ className: "text-foreground" }}
          >
            {({ isActive }) => (
              <>
                <span
                  className={cn(
                    "absolute inset-x-6 top-0 h-0.5 rounded-full",
                    isActive ? "bg-foreground" : "bg-transparent",
                  )}
                />
                <Icon className="size-5" />
                <span className="text-[11px] leading-none">{label}</span>
              </>
            )}
          </Link>
        ))}
      </div>
    </nav>
  );
}

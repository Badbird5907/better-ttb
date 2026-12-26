import { TriangleAlert } from "lucide-react";
import * as React from "react";

import { cn } from "@/lib/utils";

export interface Notice {
  key: string;
  text: string;
  tone?: "warn" | "error";
  action?: React.ReactNode;
}

/** Everything wrong with the plan, one line each, in a single quiet list. */
export function NoticeList({ notices }: { notices: readonly Notice[] }) {
  if (notices.length === 0) {
    return null;
  }

  return (
    <ul className="space-y-1.5 text-sm">
      {notices.map((notice) => (
        <li key={notice.key} className="flex items-start gap-2">
          <TriangleAlert
            aria-hidden="true"
            className={cn(
              "mt-0.5 size-4 shrink-0",
              notice.tone === "error"
                ? "text-destructive"
                : "text-amber-600 dark:text-amber-400",
            )}
          />
          <span>
            {notice.text} {notice.action}
          </span>
        </li>
      ))}
    </ul>
  );
}

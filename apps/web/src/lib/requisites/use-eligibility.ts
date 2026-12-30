import { useMemo } from "react";

import { usePassedCourses } from "@/lib/use-passed-courses";
import { useEligibilityAnswers } from "@/stores/eligibility";
import { activePlanFromState, usePlanStore } from "@/stores/plan";
import type { EligibilityContext, EligibilityStatus } from "./eligibility-types";

const labels: Record<EligibilityStatus, string> = {
  met: "Met",
  "on-track": "On track",
  "grade-pending": "Grade pending",
  review: "Needs review",
  missing: "Missing",
  "none-listed": "None listed",
};

export function eligibilityLabel(status: EligibilityStatus): string {
  return labels[status];
}

export function useEligibilityContext(): EligibilityContext {
  const completed = usePassedCourses();
  const pinned = usePlanStore((state) => activePlanFromState(state).pinned);
  const { faculty, cumulativeGpa, historyComplete, permissions } = useEligibilityAnswers();
  const reported = useMemo(() => new Set(permissions), [permissions]);

  return useMemo(
    () => ({ completed, planned: pinned, faculty, cumulativeGpa, historyComplete, permissions: reported }),
    [completed, pinned, faculty, cumulativeGpa, historyComplete, reported],
  );
}

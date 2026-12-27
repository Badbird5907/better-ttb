import { DEMO_MODE } from "@/lib/demo/mode";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { usePostHog } from "@posthog/react";
import type { Course } from "@better-ttb/shared";
import { Import } from "lucide-react";
import * as React from "react";

import { HeaderBar } from "@/components/app-header";
import { MobileNav } from "@/components/app-nav";
import { MoreMenu } from "@/components/more-menu";
import { NoticeList, type Notice } from "@/components/timetable/notice-list";
import { WeekGrid } from "@/components/timetable/WeekGrid";
import { Button } from "@/components/ui/button";
import { formatCredits } from "@/lib/credits";
import { parsePlanImport } from "@/lib/plan-io";
import { TERMS, TERM_LABELS } from "@/lib/term";
import { useCatalogForSessions } from "@/lib/use-catalog";
import {
  buildTermBlocks,
  computeCreditTotals,
  courseKey,
  detectLinkageViolationSectionKeys,
  findPlanSelectionIssues,
  pinnedKey,
  planSelectedFromTimetableSections,
  selectedSectionsFromPlan,
} from "@/lib/timetable";
import { useCatalogStore } from "@/stores/catalog";
import { type Plan, usePlanStore } from "@/stores/plan";

export const Route = createFileRoute("/p/$id")({
  head: () => ({ meta: [{ title: "Shared plan · better-ttb" }] }),
  component: SharedPlanRoute,
});

function SharedPlanRoute() {
  const posthog = usePostHog();
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const catalog = useCatalogStore((state) => state.catalog);
  const importPlan = usePlanStore((state) => state.importPlan);
  const [plan, setPlan] = React.useState<Plan | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;

    async function loadSharedPlan() {
      setLoading(true);
      setError(null);

      try {
        if (DEMO_MODE) {
          const { samplePlans } = await import("@/lib/demo/workspace");
          if (!cancelled) setPlan(samplePlans()[0]!);
          return;
        }
        const response = await fetch(`/api/share/${id}`);

        if (!response.ok) {
          throw new Error(response.status === 404 ? "Shared plan not found." : `Share fetch failed with HTTP ${response.status}`);
        }

        const parsed = parsePlanImport((await response.json()) as unknown);

        if (!parsed) {
          throw new Error("Shared plan has an unexpected shape.");
        }

        if (!cancelled) {
          setPlan(parsed);
        }
      } catch (fetchError) {
        if (!cancelled) {
          setError(fetchError instanceof Error ? fetchError.message : String(fetchError));
          setPlan(null);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadSharedPlan();

    return () => {
      cancelled = true;
    };
  }, [id]);

  useCatalogForSessions(plan?.sessions ?? null);

  const coursesByKey = React.useMemo(() => {
    const map = new Map<string, Course>();

    catalog?.courses.forEach((course) => map.set(courseKey(course), course));
    return map;
  }, [catalog]);
  const selected = React.useMemo(
    () => (plan ? selectedSectionsFromPlan(plan, coursesByKey) : []),
    [coursesByKey, plan],
  );
  const planSelectionIssues = React.useMemo(
    () => (plan ? findPlanSelectionIssues(plan, coursesByKey) : []),
    [coursesByKey, plan],
  );
  const disallowedSectionKeys = React.useMemo(
    () =>
      detectLinkageViolationSectionKeys(planSelectedFromTimetableSections(selected)),
    [selected],
  );
  const fall = React.useMemo(
    () => buildTermBlocks(selected, "fall", { disallowedSectionKeys }),
    [disallowedSectionKeys, selected],
  );
  const winter = React.useMemo(
    () => buildTermBlocks(selected, "winter", { disallowedSectionKeys }),
    [disallowedSectionKeys, selected],
  );
  const credits = React.useMemo(
    () => (plan ? computeCreditTotals(plan, coursesByKey) : { fall: 0, winter: 0 }),
    [coursesByKey, plan],
  );
  const hasConflicts =
    fall.blocks.some((block) => block.conflict) ||
    winter.blocks.some((block) => block.conflict);
  const hasDisallowed =
    fall.blocks.some((block) => block.disallowed) ||
    winter.blocks.some((block) => block.disallowed);

  const notices: Notice[] = [];

  if (hasConflicts) {
    notices.push({
      key: "conflicts",
      tone: "error",
      text: "Some classes overlap. They're outlined in red.",
    });
  }

  if (hasDisallowed) {
    notices.push({
      key: "linkage",
      tone: "warn",
      text: "Greyed classes have to be taken with a different lecture or tutorial.",
    });
  }

  if (planSelectionIssues.length > 0) {
    notices.push({
      key: "missing",
      tone: "warn",
      text: `${planSelectionIssues.length} ${planSelectionIssues.length === 1 ? "section is" : "sections are"} no longer offered.`,
    });
  }

  function importSharedPlan() {
    if (!plan) {
      return;
    }

    importPlan(plan);
    posthog.capture("shared_plan_imported", {
      share_id: id,
      pinned_course_count: plan.pinned.length,
    });
    void navigate({ to: "/timetable" });
  }

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <HeaderBar>
        <Button type="button" size="sm" onClick={importSharedPlan} disabled={!plan}>
          <Import />
          Save to my plans
        </Button>
        <MoreMenu />
      </HeaderBar>

      <section className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col gap-5 overflow-y-auto p-4 pb-16 md:pb-4">
        {loading && <p className="text-sm text-muted-foreground">Loading shared plan.</p>}
        {error && <p className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
        {plan && (
          <>
            <div>
              <h1 className="text-xl font-semibold">{plan.name}</h1>
              <p className="text-sm text-muted-foreground">
                Shared plan · {plan.pinned.length}{" "}
                {plan.pinned.length === 1 ? "course" : "courses"}
              </p>
            </div>

            <NoticeList notices={notices} />

            <div className="grid min-w-0 gap-x-4 gap-y-6 xl:grid-cols-2">
              {TERMS.map((term) => (
                <section key={term} className="min-w-0 space-y-2">
                  <h2 className="text-sm font-medium">
                    {TERM_LABELS[term]}{" "}
                    <span className="font-normal text-muted-foreground">
                      {formatCredits(credits[term])} credits
                    </span>
                  </h2>
                  <WeekGrid blocks={(term === "fall" ? fall : winter).blocks} />
                </section>
              ))}
            </div>

            <section>
              <h2 className="text-sm font-medium">Courses</h2>
              <ul className="mt-2 divide-y border-y text-sm">
                {plan.pinned.map((pinned) => {
                  const course = coursesByKey.get(pinnedKey(pinned));
                  const sections = Object.values(pinned.chosen).filter(
                    (section): section is string => typeof section === "string",
                  );

                  return (
                    <li
                      key={pinnedKey(pinned)}
                      className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2"
                    >
                      <span>
                        <span className="font-medium">{pinned.courseCode}</span>{" "}
                        <span className="text-muted-foreground">{course?.name}</span>
                      </span>
                      <span className="text-muted-foreground">
                        {sections.length > 0 ? sections.join(", ") : "No sections picked"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          </>
        )}
      </section>

      <MobileNav />
    </main>
  );
}

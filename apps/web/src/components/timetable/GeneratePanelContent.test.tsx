import { generate } from "@better-ttb/generator";
import { FALL_2026, WINTER_2027, type Course, type Section } from "@better-ttb/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { demoCatalog } from "@/lib/demo/catalog";
import { createInitialPlanState } from "@/stores/plan";
import { GeneratePanelBody } from "./GeneratePanelContent";

const [base] = demoCatalog([FALL_2026]).courses as [Course];

function wednesday(name: string, hour: number): Section {
  return {
    ...base.sections[0]!,
    name,
    teachMethod: name.slice(0, 3),
    sectionNumber: name.slice(3),
    linkedMeetingSections: null,
    meetingTimes: [
      {
        ...base.sections[0]!.meetingTimes[0]!,
        start: { day: 3, millisofday: hour * 3_600_000 },
        end: { day: 3, millisofday: (hour + 1) * 3_600_000 },
        sessionCode: WINTER_2027,
      },
    ],
  };
}

function panelFor(sections: Section[]): string {
  const course: Course = { ...base, code: "ESC301H1", sectionCode: "Y", sections };
  const result = generate([{ course }], { rules: [] });
  expect(result.candidates).toHaveLength(1);

  return renderToStaticMarkup(
    <TooltipProvider>
      <GeneratePanelBody
        activePlan={createInitialPlanState("plan").plans[0]!}
        courses={[course]}
        term="winter"
        blockedWindows={[]}
        blockoutMode={false}
        workerState="done"
        workerError={null}
        result={result}
        sort="score"
        sortedCandidates={result.candidates}
        previewKey={null}
        renderLockedChoices={() => null}
        renderRuleEditor={() => null}
        onRun={() => {}}
        onToggleBlockout={() => {}}
        onPreviewCandidate={() => {}}
        onApplyPreview={() => {}}
        onDiscardPreview={() => {}}
        onSaveVariation={() => null}
        onSortChange={() => {}}
      />
    </TooltipProvider>,
  );
}

// ESC301H1 Y: the only lecture and all eight tutorials meet winter Wednesday at 17:00.
it("offers a course that overlaps itself in the official timetable, with a warning", () => {
  const html = panelFor([wednesday("LEC0101", 17), wednesday("TUT0101", 17)]);
  expect(html).toContain("1 option");
  expect(html).toContain("sections of ESC301H1 always overlap each other");
});

it("does not warn when the sections of a course fit together", () => {
  expect(panelFor([wednesday("LEC0101", 17), wednesday("TUT0101", 15)])).not.toContain("overlap");
});

it("shows pairing advice alongside a selectable generated option", () => {
  const html = panelFor([
    wednesday("LEC01", 10),
    { ...wednesday("PRA0001", 13), recommendedPartner: "TUT0001" },
    { ...wednesday("TUT0002", 19), recommendedPartner: "PRA0002" },
  ]);
  expect(html).toContain("1 option");
  expect(html).toContain("recommends pairing PRA0001 with TUT0001 or PRA0002 with TUT0002.");
});

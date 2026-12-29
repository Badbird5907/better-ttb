import { courseCreditWeight, type Course } from "@better-ttb/shared";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BreadthJumpChip, BreadthPanel } from "@/components/degree/breadth-panel";
import { useBreadth } from "@/components/degree/use-breadth";
import { normalizeLibrary } from "@/lib/sync/library";
import {
  breadthOf,
  buildBreadthIndex,
  evaluateBreadth,
  type BreadthAssignments,
} from "./breadth";

const shown = vi.hoisted(() => ({
  assignments: {} as Record<string, unknown>,
  completed: {} as Record<string, null>,
  assign: vi.fn(),
  /** Every picker on the page, by its label. */
  pickers: new Map<string, { value: string; choose: (value: string) => void }>(),
  open: { value: "", choose: (_: string) => {} },
}));

vi.mock("@/components/degree/use-breadth", () => ({ useBreadth: vi.fn() }));
vi.mock("@/stores/breadth", async (original) => ({
  ...(await original<object>()),
  useBreadthStore: (selector: (state: unknown) => unknown) => selector(shown),
}));
vi.mock("@/stores/completed-courses", async (original) => ({
  ...(await original<object>()),
  useCompletedCoursesStore: (selector: (state: unknown) => unknown) =>
    selector({ courses: shown.completed }),
}));
vi.mock("@/components/ui/select", () => {
  const Slot = ({ children }: { children?: ReactNode }) => children;

  return {
    Select: (props: {
      value: string;
      onValueChange: (value: string) => void;
      children: ReactNode;
    }) => {
      shown.open = { value: props.value, choose: props.onValueChange };
      return props.children;
    },
    SelectTrigger: (props: { "aria-label": string; children: ReactNode }) => {
      shown.pickers.set(props["aria-label"], shown.open);
      return props.children;
    },
    SelectValue: ({ placeholder }: { placeholder?: string }) => placeholder ?? null,
    SelectContent: Slot,
    SelectItem: Slot,
  };
});

type Details = Partial<Pick<Course, "name" | "sectionCode">> & {
  /** Categories in the Arts & Science calendar. */
  calendar?: number[];
  campus?: "ARTSC" | "ERIN" | "SCAR" | "APSC";
};

/** A course as the timetable lists it, tagged with `tags`. */
function course(
  code: string,
  tags: number[],
  { name = code, sectionCode = "F", calendar, campus = "ARTSC" }: Details = {},
): Course {
  return {
    code,
    name,
    sectionCode,
    maxCredit: courseCreditWeight(code),
    faculty: { code: campus },
    breadths: [{ breadthTypes: tags.map((tag) => ({ kind: "BREADTH", code: `BR=${tag}` })) }],
    cmCourseInfo: calendar
      ? { breadthRequirements: calendar.map((category) => `Category (${category})`) }
      : null,
  } as unknown as Course;
}

const listed = (code: string, ...categories: number[]) =>
  course(code, categories, { calendar: categories });

/** Enough of a subject to tell its usual category. */
const subject = (name: string, category: number, suffix = "H1") =>
  ["101", "201", "202", "301", "302", "401"].map((number) =>
    listed(`${name}${number}${suffix}`, category),
  );

const timetable = buildBreadthIndex([
  listed("PHL101Y1", 2),
  listed("CSC110Y1", 5),
  listed("CSC108H1", 5),
  listed("SOC100H1", 3),
  listed("SOC150H1", 3),
  listed("HIS103Y1", 3),
  listed("FAH101H1", 1),
  listed("FAH102H1", 1),
  listed("BIO120H1", 4),
  listed("ANT100Y1", 3, 4),
  ...subject("HIS", 3),
  ...subject("ENG", 1),
  ...subject("MAT", 5),
  // No line in the calendar, only this year's tag.
  course("DRM385H1", [1], {
    name: "Special Topics in Drama, Theatre and Performance Studies",
  }),
  course("NEW271H1", [5], { name: "Interdisciplinary Special Topics", calendar: [] }),
  course("VIC159H1", [1], { name: "Vic One Hundred Special Topics Seminar" }),
  course("VIC159H1", [3], {
    name: "Vic One Hundred Special Topics Seminar",
    sectionCode: "S",
  }),
  course("CIN301H5", [1], { name: "Topics in Cinema Studies", campus: "ERIN" }),
  course("ANT200H5", [], { campus: "ERIN" }),
  course("ACMC01H3", [], { campus: "SCAR" }),
  course("MGT120H5", [], { campus: "ERIN", sectionCode: "S" }),
  course("MGT120H5", [3], {
    name: "Introduction to Financial Accounting",
    campus: "ERIN",
  }),
  course("DRE201H5", [1, 3], { name: "Acting", campus: "ERIN" }),
  course("ECO220Y5", [5, 3], {
    name: "Introduction to Data Analysis and Applied Econometrics",
    campus: "ERIN",
  }),
]);

const evaluate = (codes: string[], answers: BreadthAssignments = {}) =>
  evaluateBreadth(codes, timetable, answers);

/** The panel for these completed courses. */
function panel(codes: string[], answers: BreadthAssignments = {}, pinned: string[] = []) {
  shown.assignments = { ...answers };
  shown.completed = Object.fromEntries(codes.map((code) => [code, null]));
  vi.mocked(useBreadth).mockReturnValue({
    codes: [...codes, ...pinned],
    progress: evaluate(codes, answers),
    projected: evaluate([...codes, ...pinned], answers),
    index: timetable,
  });

  return renderToStaticMarkup(createElement(BreadthPanel, { onOpenCourse: () => {} }));
}

beforeEach(() => {
  shown.pickers.clear();
  shown.assign.mockClear();
});

describe("full credits split between two categories", () => {
  // The calendar lists HIS100Y1 under both 3 and 4, but it isn't offered this year.
  const courses = ["PHL101Y1", "FAH101H1", "FAH102H1", "SOC100H1", "BIO120H1", "HIS100Y1"];

  it("counts half in each category the student chose for HIS100Y1", () => {
    const { credits, missing, isMet } = evaluate(courses, { HIS100Y1: [3, 4] });

    expect(credits).toEqual({ 1: 1, 2: 1, 3: 1, 4: 1, 5: 0 });
    expect({ missing, isMet }).toEqual({ missing: 0, isMet: true });
    // Either category alone leaves it half a credit short.
    expect(evaluate(courses, { HIS100Y1: 3 }).missing).toBe(0.5);
    expect(evaluate(courses, { HIS100Y1: 4 }).missing).toBe(0.5);

    // Here it's the half in category 4 that finishes the longer route.
    const others = ["PHL101Y1", "CSC110Y1", "HIS103Y1", "FAH101H1", "HIS100Y1"];
    expect(evaluate(others)).toMatchObject({ missing: 0.5, isMet: false });
    expect(evaluate(others, { HIS100Y1: [3, 4] }).isMet).toBe(true);
  });

  it("still splits listed courses and counts a single answer as 1.0", () => {
    expect(evaluate(["ANT100Y1"]).credits).toEqual({ 1: 0, 2: 0, 3: 0.5, 4: 0.5, 5: 0 });
    expect(evaluate(["ECO220Y5"]).credits).toEqual({ 1: 0, 2: 0, 3: 0.5, 4: 0, 5: 0.5 });
    expect(evaluate(["HIS100Y1"], { HIS100Y1: 4 }).credits[4]).toBe(1);
  });

  it("asks for a second category once the first is chosen", () => {
    panel(courses);
    expect([...shown.pickers.keys()]).toEqual(["Breadth category for HIS100Y1"]);

    panel(courses, { HIS100Y1: 3 });
    const second = shown.pickers.get("Second breadth category for HIS100Y1");
    expect(second?.value).toBe("0");
    second?.choose("4");
    expect(shown.assign).toHaveBeenLastCalledWith("HIS100Y1", [3, 4]);

    panel(courses, { HIS100Y1: [3, 4] });
    shown.pickers.get("Second breadth category for HIS100Y1")?.choose("0");
    expect(shown.assign).toHaveBeenLastCalledWith("HIS100Y1", 3);
    shown.pickers.get("Breadth category for HIS100Y1")?.choose("1");
    expect(shown.assign).toHaveBeenLastCalledWith("HIS100Y1", [1, 4]);
    shown.pickers.get("Breadth category for HIS100Y1")?.choose("4");
    expect(shown.assign).toHaveBeenLastCalledWith("HIS100Y1", 4);
    shown.pickers.get("Breadth category for HIS100Y1")?.choose("0");
    expect(shown.assign).toHaveBeenLastCalledWith("HIS100Y1", 0);
  });

  it("doesn't offer half credits a second category", () => {
    panel(["HIS299H1"], { HIS299H1: 3 });
    expect([...shown.pickers.keys()]).toEqual(["Breadth category for HIS299H1"]);
  });

  it("keeps split answers when loading and syncing, and drops malformed ones", () => {
    const breadth = {
      HIS100Y1: [3, 4],
      ENG398Y0: 0,
      HIS109Y1: 3,
      HIS101Y1: [3, 3],
      HIS205Y1: [3],
      HIS341Y1: [0, 3],
      HIS344Y1: [1, 2, 3],
      HIS385Y1: "3",
    };

    expect(normalizeLibrary({ version: 1, plans: [], breadth }).breadth).toEqual({
      HIS100Y1: [3, 4],
      ENG398Y0: 0,
      HIS109Y1: 3,
    });
  });
});

describe("courses whose category changes from year to year", () => {
  it("uses this year's tag only until the student says otherwise", () => {
    // "Special Topics vary for Breadth distribution depending on the course content."
    for (const [code, tag] of [["DRM385H1", 1], ["NEW271H1", 5], ["CIN301H5", 1]] as const) {
      expect(breadthOf(code, timetable, {})).toEqual([tag]);
      expect(breadthOf(code, timetable, { [code]: 4 })).toEqual([4]);
      expect(breadthOf(code, timetable, { [code]: 0 })).toEqual([]);
    }
  });

  it("doesn't let an old answer replace a settled category", () => {
    expect(breadthOf("CSC108H1", timetable, { CSC108H1: 4 })).toEqual([5]);
    expect(breadthOf("MGT120H5", timetable, { MGT120H5: 4 })).toEqual([3]);
    expect(breadthOf("ANT100Y1", timetable, { ANT100Y1: 1 })).toEqual([3, 4]);
  });

  it("asks about completed topics courses, starting from this year's category", () => {
    const html = panel(["CSC108H1", "DRM385H1"], {}, ["NEW271H1"]);

    expect([...shown.pickers.keys()]).toEqual(["Breadth category for DRM385H1"]);
    expect(shown.pickers.get("Breadth category for DRM385H1")?.value).toBe("1");
    expect(html).toContain("Change it if yours was different.");
  });

  it("still leaves VIC159H1 to the student when its offerings disagree", () => {
    expect(evaluate(["VIC159H1"]).unplaced).toEqual(["VIC159H1"]);
    expect(evaluate(["VIC159H1"], { VIC159H1: 3 }).credits[3]).toBe(0.5);
  });
});

describe("courses that may have no category", () => {
  const almost = ["PHL101Y1", "HIS103Y1", "CSC110Y1"];

  it("keeps saved Arts & Science choices editable when campus courses appear without tags", () => {
    const codes = [...almost, "ANT200H5", "ACMC01H3"];
    const answers = { ANT200H5: 4, ACMC01H3: 4 } as const;
    expect(evaluate(codes).missing).toBe(1);
    expect(evaluate(codes, answers).isMet).toBe(true);

    const html = panel(codes, answers);
    expect(html).toContain("No Arts &amp; Science category listed");
    expect(shown.pickers.get("Breadth category for ANT200H5")?.value).toBe("4");
    const picker = shown.pickers.get("Breadth category for ACMC01H3");
    expect(picker?.value).toBe("4");
    picker?.choose("0");
    expect(shown.assign).toHaveBeenLastCalledWith("ACMC01H3", 0);
  });

  it("doesn't guess for research, excursion and topics codes", () => {
    // The calendar has no Breadth line for ENG398Y0 or the 299 and 399 courses.
    for (const code of ["ENG398Y0", "ENG299Y1", "ENG399H1", "HIS389H0", "ENG296Y0"]) {
      expect(evaluate([...almost, code])).toMatchObject({ missing: 1, unplaced: [code] });
    }

    expect(evaluate([...almost, "ENG398Y0"], { ENG398Y0: 1 }).missing).toBe(0);
  });

  it("counts courses without a category against a subject's usual one", () => {
    // Most Management courses at UTM have none; the tagged ones are all in 3.
    const management = buildBreadthIndex([
      ...["MGT120H5", "MGT150H5", "MGT252H5", "MGT262H5", "MGT371H5", "MGT374H5"].map((code) =>
        course(code, [3], { campus: "ERIN" }),
      ),
      ...["MGT220H5", "MGT223H5"].map((code) => course(code, [], { campus: "ERIN" })),
    ]);

    expect(evaluateBreadth(["MGT224H5"], management).unplaced).toEqual(["MGT224H5"]);
  });

  it("still suggests a category where nearly every course shares one", () => {
    expect(breadthOf("MAT137Y1", timetable, {})).toEqual([5]);
    expect(breadthOf("ENG250Y1", timetable, {})).toEqual([1]);
  });

  it("never calls the requirement done on a suggestion alone", () => {
    const courses = [...almost, "ENG250Y1"];
    expect(evaluate(courses)).toMatchObject({ missing: 0, isMet: false });

    const html = panel(courses);
    expect(html).not.toContain("Done");
    expect(html).toContain("4.0 / 4.0 credits");
    expect(html).toContain("if the suggested categories below are right.");
    expect(html).toContain("Suggested: 1. Creative and Cultural Representations");
    expect(renderToStaticMarkup(createElement(BreadthJumpChip))).toContain("99%");

    // Choosing the suggested category confirms it.
    const picker = shown.pickers.get("Breadth category for ENG250Y1");
    expect(picker?.value).toBe("");
    picker?.choose("1");
    expect(shown.assign).toHaveBeenLastCalledWith("ENG250Y1", 1);

    expect(evaluate(courses, { ENG250Y1: 1 }).isMet).toBe(true);
    expect(panel(courses, { ENG250Y1: 1 })).toContain("Done");
    expect(renderToStaticMarkup(createElement(BreadthJumpChip))).toContain("100%");
  });

  it("is done when the requirement is met without the suggestion", () => {
    const html = panel([...almost, "FAH101H1", "FAH102H1", "ENG250Y1"]);
    expect(html).toContain("Done");
    expect(html).toContain("You&#x27;ve met it.");
  });
});

describe("half credits listed under two categories", () => {
  const courses = ["PHL101Y1", "CSC110Y1", "FAH102H1", "FAH101H1", "BIO120H1", "DRE201H5"];

  it("counts DRE201H5 toward the one category the student chose", () => {
    expect(evaluate(courses)).toMatchObject({ missing: 0.5, unplaced: ["DRE201H5"] });
    expect(evaluate(courses, { DRE201H5: 3 }).credits).toEqual({
      1: 1,
      2: 1,
      3: 0.5,
      4: 0.5,
      5: 1,
    });
    expect(evaluate(courses, { DRE201H5: 3 }).isMet).toBe(true);
    expect(evaluate(courses, { DRE201H5: 1 }).credits[1]).toBe(1.5);
  });

  it("asks which one", () => {
    const html = panel(courses);
    expect([...shown.pickers.keys()]).toEqual(["Breadth category for DRE201H5"]);
    expect(html).toContain("Listed under categories 1 and 3");
  });
});

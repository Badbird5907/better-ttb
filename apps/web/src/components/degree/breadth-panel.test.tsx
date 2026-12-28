import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { evaluateBreadth, type BreadthIndex } from "@/lib/degree/breadth";
import { BreadthPanel } from "./breadth-panel";
import { useBreadth } from "./use-breadth";

vi.mock("./use-breadth", () => ({ useBreadth: vi.fn() }));

it("distinguishes conflicting offerings from missing courses in the manual picker", () => {
  const index: BreadthIndex = {
    listed: new Map(),
    weights: new Map([["VIC159H1", 0.5]]),
    usual: new Map(),
  };
  const codes = ["VIC159H1", "FOO100H1"];
  const progress = evaluateBreadth(codes, index);
  vi.mocked(useBreadth).mockReturnValue({ codes, progress, projected: progress, index });

  const html = renderToStaticMarkup(<BreadthPanel onOpenCourse={() => {}} />);
  expect(html).toContain("Offerings have different categories.");
  expect(html.match(/Missing from this year’s timetable/g)).toHaveLength(1);
  for (const code of codes) expect(html).toContain(`Breadth category for ${code}`);
});

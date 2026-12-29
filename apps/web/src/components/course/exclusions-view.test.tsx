import type { Course } from "@better-ttb/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { buildRequisiteGraph } from "@/lib/requisites/graph";
import { ExclusionsView } from "./exclusions-view";

const catalog = (codes: string[]) =>
  buildRequisiteGraph(codes.map((code) => ({ code, sectionCode: "F", cmCourseInfo: null }) as unknown as Course));

/** What the reader sees, and which course chips can be opened. */
function render(courseCode: string, html: string, codes: string[] = []) {
  const markup = renderToStaticMarkup(
    <TooltipProvider>
      <ExclusionsView html={html} courseCode={courseCode} graph={catalog(codes)} onOpenCourse={() => undefined} />
    </TooltipProvider>,
  );
  const buttons = [...markup.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((match) => match[1]!);
  return {
    text: markup.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " "),
    links: buttons.filter((label) => /^[A-Z]{3}/.test(label)),
  };
}

describe("ExclusionsView", () => {
  it("opens the courses a UTSC code without a campus digit can mean", () => {
    const { text, links } = render("CSCA08H3", "CSCA20H3, CSC108H, CSC110H, CSC120H.", [
      "CSCA08H3", "CSCA20H3", "CSC108H1", "CSC108H5", "CSC110Y1",
    ]);
    expect(links).toEqual(["CSCA20H3", "CSC108H1", "CSC108H5"]);
    // Not in this catalog, so shown the way the calendar writes them.
    expect(text).toContain("CSC110H");
    expect(text).toContain("CSC120H");
  });

  it("does not list the exceptions of PHY202H1 as exclusions", () => {
    const { text, links } = render(
      "PHY202H1",
      "Any PHY course taken previously or concurrently (except PHY196H1/ PHY100H1/ PHY205H1/ PHY207H1).",
      ["PHY100H1", "PHY131H1", "PHY205H1", "PHY207H1"],
    );
    expect(links).toEqual([]);
    expect(text).toContain("Any PHY course taken previously or concurrently (except PHY196H1/ PHY100H1");
  });

  it("keeps the topic of an exclusion and the courses that go together", () => {
    const topic = render("BIO419H5", "BIO484H5 (Fall 2018) or MGY420H1", ["BIO484H5", "MGY420H1"]);
    expect(topic.links).toEqual(["MGY420H1"]);
    expect(topic.text).toContain("BIO484H5 (Fall 2018)");

    const pair = render("COG497Y1", "(COG498H1, COG499H1)", ["COG498H1", "COG499H1"]);
    expect(pair.text).toContain("All of COG498H1 COG499H1");
  });

  it("leaves the course itself out and says when nothing is listed", () => {
    const { links } = render(
      "BIOB99H3",
      "BIOB99H3 may not be taken after or concurrently with BIOD95H3, BIOD98Y3 or BIOD99Y3.",
      ["BIOB99H3", "BIOD95H3", "BIOD98Y3", "BIOD99Y3"],
    );
    expect(links).toEqual(["BIOD95H3", "BIOD98Y3", "BIOD99Y3"]);
    expect(render("CSC108H1", "").text).toContain("None listed");
  });

  it("shows the title beside a course FAH292H5 excludes", () => {
    const { text, links } = render(
      "FAH292H5",
      "FAH248H5: Canadian Painting 1665-1960 (formerly FAH286H1) or VPHB60H3: Canadian Visual Art",
      ["FAH248H5", "VPHB60H3"],
    );
    expect(links).toEqual(["FAH248H5", "VPHB60H3"]);
    expect(text).toContain("FAH248H5 Canadian Painting 1665-1960");
    expect(text).toContain("VPHB60H3 Canadian Visual Art");
  });

  it("says when only the order matters", () => {
    const { text } = render(
      "CSCA08H3",
      "CSCA20H3, CSC108H. CSCA08H3 may not be taken after or concurrently with CSCA48H3.",
      ["CSCA20H3", "CSC108H1", "CSCA48H3"],
    );
    expect(text).toContain("CSCA20H3 CSC108H1 If taken before or with this course: CSCA48H3");
    expect(render("GER205H1", "GER300Y1 and GER301H1 taken previously.").text).toContain(
      "If taken before this course: GER300Y1 GER301H1",
    );
    expect(render("CSC369H1", "CSC369H5, CSCC69H3").text).not.toContain("If taken");
  });
});

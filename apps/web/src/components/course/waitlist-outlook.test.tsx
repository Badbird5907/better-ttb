import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { OutlookAnswer, OutlookMethod } from "./waitlist-outlook";

const render = (props: React.ComponentProps<typeof OutlookAnswer>) => [
  renderToStaticMarkup(<OutlookAnswer {...props} />),
  renderToStaticMarkup(<OutlookMethod {...props} />),
];

describe("waitlist outlook result", () => {
  it("leads with a rating and keeps the counts in the disclosure", () => {
    const [answer, method] = render({
      position: 46,
      comparison: { hits: 9, total: 19, winters: 4, level: "medium" },
    });
    expect(answer).toContain("Medium likelihood");
    expect(answer).toContain("spot 46");
    expect(answer).toContain("We can’t see who got a seat");
    expect(answer).not.toContain("19");
    expect(method).toContain("19 similar-sized sections");
    expect(method).toContain("Past counts don’t show who got in");
  });

  it("gives sparse and missing history no likelihood", () => {
    for (const comparison of [
      { hits: 3, total: 3, winters: 2, level: "limited" as const },
      null,
    ]) {
      const html = render({ position: 5, comparison }).join("");
      expect(html).toContain("Not enough history");
      expect(html).not.toContain("likelihood");
    }
  });
});

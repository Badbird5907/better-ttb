import { expect, it } from "vitest";

import { formatCredits, totalCredits } from "./utils";

it("totals fractional and zero credits alongside courses outside the catalog", () => {
  const weights = new Map([["APS100H1", 0.25], ["CIV382Y1", 0]]);
  const total = totalCredits(["APS100H1", "CIV382Y1", "MAT137Y1", "CSC108H1"], weights);
  expect(formatCredits(total)).toBe("1.75");
});

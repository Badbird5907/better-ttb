import { expect, it } from "vitest";
import { sectionAllowedByLinkage, selectionSatisfiesLinkage } from "../src";

const lecture = { name: "LEC0101", teachMethod: "LEC", linkedMeetingSections: [] };
const tutorial = {
  name: "TUT0101", teachMethod: "TUT",
  linkedMeetingSections: [{ teachMethod: "LEC", sectionNumber: "0101", type: null }],
};
const practical = {
  name: "PRA0101", teachMethod: "PRA",
  linkedMeetingSections: [{ teachMethod: "TUT", sectionNumber: "0101", type: null }],
};

it("PHY136H5 accepts a partial LEC + PRA but still checks the intervening tutorial", () => {
  expect(sectionAllowedByLinkage(practical, [lecture])).toBe(true);
  expect(selectionSatisfiesLinkage([lecture, practical, tutorial])).toBe(true);
  expect(selectionSatisfiesLinkage([lecture, practical, { ...tutorial, name: "TUT0102" }])).toBe(false);
});

it("BIO202H5 checks the mandatory practical even when a lecture link matches", () => {
  const loose = { ...practical, name: "PRA0123" };
  const required = { ...tutorial, requiredPractical: "PRA0101" };
  expect(sectionAllowedByLinkage(loose, [lecture, required])).toBe(false);
  expect(sectionAllowedByLinkage(required, [lecture, loose])).toBe(false);
  expect(selectionSatisfiesLinkage([lecture, required, practical])).toBe(true);
});

import type { LinkedMeetingSection, Section } from "./ttb-api";

type SectionLike = Pick<Section, "name" | "teachMethod" | "linkedMeetingSections" | "requiredPractical">;

/**
 * Returns the resolved name for a linked meeting section reference,
 * e.g. { teachMethod: "LEC", sectionNumber: "0101" } → "LEC0101".
 */
export function linkedSectionName(ref: LinkedMeetingSection): string {
  return ref.teachMethod + ref.sectionNumber;
}

/**
 * Determines whether `candidate` is permitted given the currently-selected
 * sections for OTHER teach methods (`selectedOthers`).
 *
 * Any entries in `selectedOthers` that share the candidate's teach method
 * are silently ignored so callers can be sloppy.
 */
export function sectionAllowedByLinkage(
  candidate: SectionLike,
  selectedOthers: Array<SectionLike>,
): boolean {
  return selectedOthers.every((other) => {
    if (other.teachMethod === candidate.teachMethod) return true;

    // The note can be stricter than the feed, which sometimes lists every
    // tutorial against a newly opened practical. Check it in both directions.
    if (candidate.requiredPractical && other.teachMethod === "PRA") {
      return other.name === candidate.requiredPractical;
    }
    if (other.requiredPractical && candidate.teachMethod === "PRA") {
      return candidate.name === other.requiredPractical;
    }
    if (candidate.linkedMeetingSections == null) return true;

    // Links are often one-way. A PRA linked only to a TUT says nothing
    // about the lecture, and matching the lecture cannot excuse a wrong TUT.
    const outgoing = linksToMethod(candidate, other.teachMethod);
    const incoming = linksToMethod(other, candidate.teachMethod);
    return (
      (!outgoing.length && !incoming.length) ||
      outgoing.some((ref) => linkedSectionName(ref) === other.name) ||
      incoming.some((ref) => linkedSectionName(ref) === candidate.name)
    );
  });
}

function linksToMethod(section: SectionLike, method: string): LinkedMeetingSection[] {
  return (section.linkedMeetingSections ?? []).filter((ref) => ref.teachMethod === method);
}

/**
 * Returns true iff every section in a full combination is mutually allowed.
 * For each section, checks `sectionAllowedByLinkage` against all the others.
 */
export function selectionSatisfiesLinkage(sections: Array<SectionLike>): boolean {
  return sections.every((section) =>
    sectionAllowedByLinkage(
      section,
      sections.filter((other) => other.teachMethod !== section.teachMethod),
    ),
  );
}

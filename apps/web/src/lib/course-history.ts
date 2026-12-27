import type { SectionCode } from "@better-ttb/shared";

export interface Offering {
  session: string;
  sectionCode: SectionCode;
}

export interface HistoryPoint {
  day: string;
  enrolled: number | null;
  combined: number | null;
  waitlist: number | null;
}

export interface CourseHistory {
  offerings: Offering[];
  selected: Offering;
  points: HistoryPoint[];
  estimate: {
    start: string;
    end: string;
    initial: number;
    final: number;
    provisional: boolean;
  } | null;
  unavailable: string | null;
}

export function offeringKey(offering: Offering) {
  return offering.session + offering.sectionCode;
}

export function offeringLabel({ session, sectionCode }: Offering) {
  const year = Number(session.slice(0, 4));
  if (session.endsWith("5")) {
    const term = { F: "May–Jun", S: "Jul–Aug", Y: "Summer" }[sectionCode];
    return `${term} ${year}`;
  }
  if (sectionCode === "Y") return `Fall ${year} – Winter ${year + 1}`;
  return sectionCode === "F" ? `Fall ${year}` : `Winter ${year + 1}`;
}

export function dayNumber(day: string) {
  return Date.parse(day) / 86_400_000;
}

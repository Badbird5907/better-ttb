import { generate } from "@better-ttb/generator";
import { crossesCampuses, type Course, type MeetingTime } from "@better-ttb/shared";
import { expect, it } from "vitest";

import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";
import { BUILDING_INDEX } from "./buildings";
import { scopeBuildings } from "./campus";
import { normalizeEngineeringMeetings } from "./engineering-meetings";
import { buildIcsCalendar } from "./ics";
import { buildDayItinerary, transferMarkerIndices } from "./itinerary";
import { walkFromPreviousBlock } from "./section-alternatives";
import { buildTermBlocks, hasInterCampusCommute } from "./timetable";

const base = csc108Course.sections[0]!;

function slot(buildingCode: string, start: number, suffix = ""): MeetingTime {
  return {
    ...base.meetingTimes[0]!,
    start: { day: 2, millisofday: start * 3_600_000 },
    end: { day: 2, millisofday: (start + 3) * 3_600_000 },
    building: {
      buildingCode, buildingRoomSuffix: suffix, buildingRoomNumber: "", buildingUrl: "", buildingName: null,
    },
  };
}

function offering(code: string, ...meetingTimes: MeetingTime[]) {
  const course: Course = scopeBuildings(normalizeEngineeringMeetings({
    ...csc108Course, code, faculty: { code: code.endsWith("5") ? "ERIN" : code.endsWith("3") ? "SCAR" : "APSC", name: "" },
    sections: [{ ...base, name: "PRA0101", teachMethod: "PRA", meetingTimes }],
  }));
  const section = course.sections[0]!;
  return {
    course, section, teachMethod: section.teachMethod, key: code, courseKey: code,
    pinned: { courseCode: code, sectionCode: course.sectionCode, chosen: { PRA: section.name } },
  };
}

it("merges CHM396H5's DV B and DV C without losing the scoped room options", () => {
  const row = offering("CHM396H5", slot("DV", 13, "B"), slot("DV", 13, "C"));
  expect(buildTermBlocks([row], "fall").blocks).toMatchObject([
    { buildingCode: "UTM-DV", room: "UTM-DV B / UTM-DV C" },
  ]);
  const calendar = buildIcsCalendar({ calendarName: "Test", selectedSections: [row] });
  expect(calendar.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(calendar).toContain("LOCATION:UTM-DV B / UTM-DV C");
  expect(scopeBuildings(normalizeEngineeringMeetings(row.course))).toBe(row.course);
});

it("warns about a commute even when a practical has two possible St. George buildings", () => {
  const practical = offering("AER210H1", slot("MB", 12), slot("WB", 12));
  const utm = offering("ANT438H5", slot("MN", 15));
  const blocks = buildTermBlocks([practical, utm], "fall").blocks;
  expect(blocks[0]!.buildingCode).toBe("");
  expect(hasInterCampusCommute(blocks)).toBe(true);
  const downtown = offering("AER372H1", slot("BA", 15));
  expect(hasInterCampusCommute(buildTermBlocks([practical, downtown], "fall").blocks)).toBe(false);
});

it("does not count merged ZZ placeholders as physical rooms", () => {
  const row = offering("CSC108H5", slot("ZZ", 10, "A"), slot("ZZ", 10, "B"));
  const other = offering("AER210H1", slot("WB", 14));
  const blocks = buildTermBlocks([row, other], "fall").blocks;
  expect(blocks[0]!.room).toBe("TBA");
  expect(hasInterCampusCommute(blocks)).toBe(false);
  expect(generate([{ course: row.course }], { rules: [] }).candidates[0]?.extras.daysOnCampus.fall).toEqual([]);
});

it("keeps both FAS147H5 slots once each at Sheridan", () => {
  const row = offering("FAS147H5", slot("SH", 14), slot("SH", 14), slot("SH", 18), slot("SH", 18));
  expect(buildTermBlocks([row], "fall").blocks.map((block) => block.room))
    .toEqual(["Sheridan College", "Sheridan College"]);
  expect(buildIcsCalendar({ calendarName: "Test", selectedSections: [row] }).match(/BEGIN:VEVENT/g))
    .toHaveLength(2);
});

it.each([
  ["ANT312H5", "DV", "FAS143H5", "SH", "Sheridan College"],
  ["CSCA08H3", "IC", "BIOC62H3", "ZO", "Toronto Zoo"],
])("shows a transit warning between %s %s and %s %s", (home, from, away, to, site) => {
  const rows = [offering(home, slot(from, 15)), offering(away, slot(to, 18))];
  const blocks = buildTermBlocks(rows, "fall").blocks;
  expect(hasInterCampusCommute(blocks)).toBe(true);
  expect(crossesCampuses(blocks[0]!.buildingCode, blocks[1]!.buildingCode)).toBe(true);
  const trip = buildDayItinerary(rows, BUILDING_INDEX, "fall", 2);
  expect(trip.markers[1]?.buildingName).toContain(site);
  expect(trip.transfers).toMatchObject([{ walkMin: null, severity: "warn" }]);
});

it.each([
  ["SECOND_AND_FOURTH_WEEK", "Weeks 2 & 4"],
  ["MANUAL", "Manual dates"],
] as const)("excludes %s online meetings from campus commutes", (repetitionTime, prefix) => {
  const online = slot("ON", 10);
  online.building.buildingRoomNumber = "LINE";
  online.repetitionTime = repetitionTime;
  const rows = [offering("CSC108H5", slot("DV", 13)), offering("CSCA08H3", online)];
  const { blocks } = buildTermBlocks(rows, "fall");
  expect(blocks[1]?.room).toBe(`${prefix} · Online`);
  expect(hasInterCampusCommute(blocks)).toBe(false);
});

it("keeps an unexplained CSC108H5 ZZ time but assigns no building, walk or campus day", () => {
  const row = offering("CSC108H5", slot("ZZ", 10), slot("UTM-ZZ", 13));
  const blocks = buildTermBlocks([row], "fall").blocks;
  expect(blocks.map((block) => block.room)).toEqual(["TBA", "TBA"]);
  expect(walkFromPreviousBlock(blocks, blocks[1]!, blocks[1]!.buildingCode)).toBeNull();
  expect(generate([{ course: row.course }], { rules: [] }).candidates[0]?.extras.daysOnCampus.fall)
    .toEqual([]);
  row.section.deliveryModes = [{ session: "20269", mode: "SYNC" }];
  expect(buildTermBlocks([row], "fall").blocks[0]?.room).toBe("Online");
});

it("CHM110H5 shows both routes into Sheridan with the correct hover endpoints", () => {
  const stop = (building: string, start: number, method: string) => {
    const time = slot(building, start);
    if (method !== "LEC") {
      time.alternateWeeks = {
        start: null, weeks: null, campus: "UTM", rotation: { offering: "CHM110H5F", method },
      };
    }
    const row = offering("CHM110H5", time);
    return { ...row, key: method };
  };
  const rows = [stop("IB", 9, "LEC"), stop("DV", 12, "PRA"), stop("MN", 12, "TUT"),
    offering("FAS143H5", slot("SH", 15))];
  const trip = buildDayItinerary(rows, BUILDING_INDEX, "fall", 2);
  const endpoints = trip.transfers.map((transfer) => transferMarkerIndices(trip.markers, transfer));
  expect(endpoints).toHaveLength(4);
  expect(endpoints).toEqual(expect.arrayContaining([
    { fromMarkerIdx: 0, toMarkerIdx: 1 }, { fromMarkerIdx: 0, toMarkerIdx: 2 },
    { fromMarkerIdx: 1, toMarkerIdx: 3 }, { fromMarkerIdx: 2, toMarkerIdx: 3 },
  ]));
  expect(trip.transfers.filter((t) => t.walkMin === null)).toHaveLength(2);
  expect(trip.totalWalkMinutes).toBe(Math.max(...trip.transfers.map((t) => t.walkMin ?? 0)));
});

it("FSC300H5 keeps the unsuffixed DV alternative in the map popup", () => {
  const row = offering("FSC300H5", slot("DV", 13), slot("DV", 13, "C"));
  const trip = buildDayItinerary([row], BUILDING_INDEX, "fall", 2);
  expect(trip.markers[0]?.stops[0]?.room).toBe("UTM-DV / UTM-DV C");
  expect(trip.markers[0]?.stops[0]?.room).toBe(buildTermBlocks([row], "fall").blocks[0]?.room);
});

it("BIO202H5 shows the longer walk into CSC309H5 in the section picker", () => {
  const rows = ["DV", "IB"].map((building, index) => {
    const time = slot(building, 14);
    if (building === "IB") time.start.millisofday = 15 * 3_600_000;
    time.alternateWeeks = {
      start: null, weeks: null, campus: "UTM",
      rotation: { offering: "BIO202H5S", method: index === 0 ? "PRA" : "TUT" },
    };
    return { ...offering("BIO202H5", time), key: building };
  });
  const blocks = buildTermBlocks(rows, "fall").blocks;
  const target = { day: 2 as const, startMillis: 17 * 3_600_000 };
  expect(walkFromPreviousBlock(blocks, target, "UTM-DH")).toEqual({ fromCode: "UTM-DV", minutes: 9 });
});

it("never schedules a walk between practicals on disjoint weeks", () => {
  function practical(code: string, building: string, start: number, weeks: string[]) {
    const time = slot(building, start);
    time.alternateWeeks = { campus: "UTM", start: weeks[0]!, weeks };
    return offering(code, time);
  }
  const odd = ["2026-09-14", "2026-09-28"];
  const even = ["2026-09-21", "2026-10-05"];
  const first = practical("BIO202H5", "DV", 9, odd);
  const second = practical("CHM110H5", "MN", 12, even);
  const together = practical("CHM110H5", "MN", 12, odd);
  const fits = (other: typeof first) => generate([{ course: first.course }, { course: other.course }], {
    rules: [{ id: "walk", kind: "max-walk", mode: "hard", weight: 1, maxWalkMinutes: 5 }],
    walkSeconds: { "UTM-DV|UTM-MN": 583 },
  }).stats.feasible;
  expect(fits(second)).toBe(1);
  expect(fits(together)).toBe(0);
  expect(buildDayItinerary([first, second], BUILDING_INDEX, "fall", 2).transfers).toEqual([]);
  const commute = (weeks: string[]) => hasInterCampusCommute(
    buildTermBlocks([first, practical("FAS143H5", "SH", 12, weeks)], "fall").blocks,
  );
  expect(commute(even)).toBe(false);
  expect(commute(odd)).toBe(true);
});

it("dated UTSC labs in the same phase can both be absent between weekly classes", () => {
  const lab = (code: string, start: number) => {
    const time = slot("IC", start);
    time.alternateWeeks = { campus: "UTSC", start: "2026-09-14", weeks: null };
    return offering(code, time);
  };
  const rows = [offering("PSYA01H3", slot("SW", 8)), lab("BIOA01H3", 11),
    lab("CHMA10H3", 14), offering("EESA01H3", slot("IA", 17))];
  const trip = buildDayItinerary(rows, BUILDING_INDEX, "fall", 2);
  expect(trip.transfers.map((t) => [t.from.courseCode, t.to.courseCode])).toEqual([
    ["PSYA01H3", "BIOA01H3"], ["CHMA10H3", "EESA01H3"], ["PSYA01H3", "EESA01H3"],
  ]);
});

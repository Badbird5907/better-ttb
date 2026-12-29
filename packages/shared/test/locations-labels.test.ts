import { describe, expect, it } from "vitest";

import {
  isNonGeographicMeetingBuilding,
  meetingLocationLabel,
  meetingRoomNumber,
} from "../src/locations";
import type { DeliveryMode } from "../src/ttb-api";

function building(buildingCode: string, buildingRoomNumber = "", buildingRoomSuffix = "", buildingUrl = "") {
  return { buildingCode, buildingRoomNumber, buildingRoomSuffix, buildingUrl };
}

function delivered(mode: DeliveryMode) {
  return { deliveryModes: [{ session: "20271", mode }] };
}

const MAP_LINK = "http://map.utoronto.ca/utsg/building/064";

describe("online meetings when TTB leaves the room blank", () => {
  // PHL245H1 S LEC0101, Mon 15:00: "held online-synchronously".
  it("labels a bare ON as Online, even in a hybrid section", () => {
    expect(isNonGeographicMeetingBuilding(building("ON"))).toBe(true);
    expect(meetingLocationLabel(building("ON"), delivered("HYBR"))).toBe("Online");
  });

  // APS160H1 F TUT0101
  it("labels a bare ON as Online in a synchronous online section", () => {
    expect(meetingLocationLabel(building("ON"), delivered("SYNC"), " ")).toBe("Online");
  });

  it("keeps a code that has a room or a campus map link as a real building", () => {
    expect(isNonGeographicMeetingBuilding(building("ON", "101"))).toBe(false);
    expect(isNonGeographicMeetingBuilding(building("ON", "", "", MAP_LINK))).toBe(false);
    expect(isNonGeographicMeetingBuilding(building("OI", "", "", MAP_LINK))).toBe(false);
  });
});

describe("room suffixes without a room number", () => {
  it.each([
    ["IFP020Y1 Y LEC0803", "WE", "C"],
    ["CHM110H5 F PRA0101", "UTM-DV", "A"],
    ["CHMB16H3 F LEC01", "UTSC-IA", "A"],
  ])("shows only the building for %s", (_offering, code, suffix) => {
    expect(meetingLocationLabel(building(code, "", suffix, MAP_LINK), delivered("INPER"))).toBe(code);
    expect(meetingLocationLabel(building(code, "", suffix, MAP_LINK), delivered("INPER"), " ")).toBe(code);
  });

  it("does not name a room or a place from a suffix alone", () => {
    expect(meetingRoomNumber(building("", "", "C"))).toBe("");
    expect(meetingLocationLabel(building("", "", "C"), delivered("INPER"))).toBe("TBA");
  });

  it("keeps the suffix of a numbered room", () => {
    expect(meetingRoomNumber(building("WB", "101", "A"))).toBe("101A");
    expect(meetingLocationLabel(building("WB", "101", "A"), delivered("INPER"), " ")).toBe("WB 101A");
  });
});

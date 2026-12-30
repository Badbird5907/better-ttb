import doorsData from "@/data/building-doors.json";
import downtown from "@/data/buildings.json";
import campuses from "@/data/campus-buildings.json";
import type { BuildingIndex } from "@/lib/itinerary";
import type { BuildingDoors } from "@/lib/walk-doors";

// Approximate site centres, not classroom entrances or walking destinations.
// Keep these out of the campus walking matrices.
const offCampusSites = [
  {
    code: "UTM-SH", name: "Sheridan College (Trafalgar Road)", shortName: "Sheridan",
    address: "1430 Trafalgar Road, Oakville", lat: 43.469, lng: -79.7,
    source: "TTB Sheridan College campus, approximate",
  },
  {
    code: "UTSC-ZO", name: "Toronto Zoo", shortName: "Zoo",
    address: "2000 Meadowvale Road, Toronto", lat: 43.817, lng: -79.185,
    source: "TTB Toronto Zoo site, approximate",
  },
];

export const buildingsData = [...downtown, ...campuses, ...offCampusSites];

interface BuildingRecord {
  code: string;
  name: string;
  shortName: string;
  address: string;
  lat: number;
  lng: number;
  source: string;
}

type BuildingCoordinates = Pick<BuildingRecord, "code" | "lat" | "lng">;

/** Mapped doors by building code. Buildings without any are left out. */
export const BUILDING_DOORS: BuildingDoors = doorsData;

/**
 * Version for route geometry cached from the vendored building coordinates.
 * Changes automatically whenever a building code, coordinate or door changes.
 */
export const BUILDING_DATA_VERSION = computeBuildingDataVersion(
  buildingsData as BuildingRecord[],
  BUILDING_DOORS,
);

/** Building coordinates + display names keyed by building code. */
export const BUILDING_INDEX: BuildingIndex = Object.fromEntries(
  (buildingsData as BuildingRecord[]).map((building) => [
    building.code,
    { name: building.name, lat: building.lat, lng: building.lng },
  ]),
);

export function computeBuildingDataVersion(
  buildings: readonly BuildingCoordinates[],
  doors: BuildingDoors = {},
): string {
  const input = [...buildings]
    .sort((left, right) => left.code.localeCompare(right.code))
    .map((building) =>
      [
        building.code.trim().toUpperCase(),
        Number(building.lat),
        Number(building.lng),
        ...(doors[building.code] ?? []).flat(),
      ].join(":"),
    )
    .join("|");
  let hash = 0x811c9dc5;

  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }

  return `b1-${(hash >>> 0).toString(36)}`;
}

/**
 * Matches OpenStreetMap `entrance=*` nodes to the vendored buildings.
 */

/** Doors a student can use. Emergency exits, garages and loading docks are not. */
const USABLE_ENTRANCES = new Set(["yes", "main", "secondary", "entrance"]);
const USABLE_ACCESS = new Set(["yes", "public", "permissive"]);

/** A door is a node on the outline, so anything further away belongs to a neighbour. */
const DOOR_TO_OUTLINE_METERS = 1;
/** Some vendored points sit just outside their building. */
const POINT_TO_OUTLINE_METERS = 5;

const METERS_PER_DEGREE_LAT = 111_195;

export function overpassQuery(buildings, marginDegrees = 0.002) {
  const lats = buildings.map((building) => building.lat);
  const lngs = buildings.map((building) => building.lng);
  const box = [
    Math.min(...lats) - marginDegrees,
    Math.min(...lngs) - marginDegrees,
    Math.max(...lats) + marginDegrees,
    Math.max(...lngs) + marginDegrees,
  ]
    .map((value) => value.toFixed(5))
    .join(",");

  return `[out:json][timeout:60];(way["building"](${box});relation["building"](${box});node["entrance"](${box}););out geom;`;
}

/**
 * Returns `{ CODE: [[lat, lng], ...] }` for every building with a usable door,
 * in building order, so a refresh only changes the lines whose doors changed.
 */
export function matchBuildingDoors(buildings, elements) {
  const outlines = elements.map(toOutline).filter(Boolean);
  const doors = elements.filter(isUsableDoor);
  const result = {};

  for (const building of buildings) {
    const outline = findOutline(building, outlines);
    if (!outline) continue;

    const matched = doors
      .filter((door) => distanceToOutline(toMeters(door.lat, door.lon), outline) <= DOOR_TO_OUTLINE_METERS)
      .sort((a, b) => a.id - b.id)
      .map((door) => [door.lat, door.lon]);

    if (matched.length > 0) result[building.code] = matched;
  }

  return result;
}

function isUsableDoor(element) {
  if (element.type !== "node") return false;
  const { entrance, access } = element.tags ?? {};
  return USABLE_ENTRANCES.has(entrance) && (access === undefined || USABLE_ACCESS.has(access));
}

function toOutline(element) {
  if (!element.tags?.building) return null;

  const rings =
    element.type === "way"
      ? [element.geometry]
      : (element.members ?? [])
          .filter((member) => member.type === "way" && member.role !== "inner")
          .map((member) => member.geometry);
  const lines = rings
    .filter((ring) => ring?.length > 1)
    .map((ring) => ring.map((point) => toMeters(point.lat, point.lon)));
  if (lines.length === 0) return null;

  const xs = lines.flat().map(([x]) => x);
  const ys = lines.flat().map(([, y]) => y);
  return {
    lines,
    size: (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)),
  };
}

/** The smallest outline around the building's point, or else the one it nearly touches. */
function findOutline(building, outlines) {
  const point = toMeters(building.lat, building.lng);
  const around = outlines.filter((outline) => contains(outline, point));
  if (around.length > 0) return around.reduce((a, b) => (b.size < a.size ? b : a));

  let nearest = null;
  let nearestDistance = POINT_TO_OUTLINE_METERS;
  for (const outline of outlines) {
    const distance = distanceToOutline(point, outline);
    if (distance <= nearestDistance) {
      nearest = outline;
      nearestDistance = distance;
    }
  }
  return nearest;
}

function toMeters(lat, lng) {
  return [lng * METERS_PER_DEGREE_LAT * Math.cos((43.66 * Math.PI) / 180), lat * METERS_PER_DEGREE_LAT];
}

function* segments(outline) {
  for (const line of outline.lines) {
    for (let i = 1; i < line.length; i += 1) yield [line[i - 1], line[i]];
  }
}

function contains(outline, [x, y]) {
  let inside = false;
  for (const [[ax, ay], [bx, by]] of segments(outline)) {
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

function distanceToOutline([x, y], outline) {
  let nearest = Infinity;
  for (const [[ax, ay], [bx, by]] of segments(outline)) {
    const dx = bx - ax;
    const dy = by - ay;
    const length = dx * dx + dy * dy;
    const t = length === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / length));
    nearest = Math.min(nearest, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return nearest;
}

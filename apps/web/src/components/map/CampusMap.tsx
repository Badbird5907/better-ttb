import { usePostHog } from "@posthog/react";
import "leaflet/dist/leaflet.css";

import * as L from "leaflet";
import { millisofdayToHHMM } from "@better-ttb/shared";
import * as React from "react";

import { useTermStore } from "@/stores/term";
import { useResolvedTheme } from "@/lib/use-theme";
import { transferMarkerIndices, type DayItinerary, type ItineraryMarker, type ItineraryTransfer } from "@/lib/itinerary";
import { fetchWalkRoute } from "@/lib/route-client";

interface CampusMapProps {
  itinerary: DayItinerary;
  /** Index (into `itinerary.transfers`) of the currently hovered transfer card, or null. */
  hoveredTransferIndex: number | null;
}

/**
 * Per-transfer layer bookkeeping so the hover effect can isolate a single route
 * without refetching or rebuilding anything. `routeLine` starts undefined and is
 * populated when the real geometry finishes loading; `fromMarkerIdx`/`toMarkerIdx`
 * point at the endpoints in `markerRefs`.
 */
interface TransferEntry {
  severity: ItineraryTransfer["severity"];
  fallbackLine: L.Polyline;
  routeLine?: L.Polyline;
  fromMarkerIdx: number;
  toMarkerIdx: number;
}

type ResolvedTheme = ReturnType<typeof useResolvedTheme>;

/** Line colours per severity (red, amber, slate), light enough to stand out on dark tiles. */
const SEVERITY_COLORS: Record<
  ResolvedTheme,
  Record<ItineraryTransfer["severity"], string>
> = {
  light: { tight: "#dc2626", warn: "#d97706", ok: "#334155" },
  dark: { tight: "#f87171", warn: "#fbbf24", ok: "#e2e8f0" },
};

const ST_GEORGE_CENTER: L.LatLngTuple = [43.6629, -79.3957];
const DEFAULT_ZOOM = 15;
const CARTO_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';
const CARTO_API_KEY = "cb1_2k0l_1_893309d99e1141c65f60012e";
const CARTO_TILE_URLS = {
  light: `https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=${CARTO_API_KEY}`,
  dark: `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=${CARTO_API_KEY}`,
} as const;

/**
 * Imperative leaflet map. Kept in a separate module that is only imported by the
 * /map route via React.lazy so leaflet lands in its own chunk and never bloats
 * the other routes. This component only renders on the client.
 */
export function CampusMap({ itinerary, hoveredTransferIndex }: CampusMapProps) {
  const posthog = usePostHog();
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const mapRef = React.useRef<L.Map | null>(null);
  const layerRef = React.useRef<L.LayerGroup | null>(null);
  const routeLayerRef = React.useRef<L.LayerGroup | null>(null);
  const tileLayerRef = React.useRef<L.TileLayer | null>(null);
  const resolvedTheme = useResolvedTheme();
  const faculty = useTermStore(state => state.faculty);

  // Per-transfer polylines + endpoint markers, rebuilt whenever the itinerary
  // changes. Kept in refs (not state) so the hover effect can restyle them
  // imperatively without triggering a rebuild or route refetch.
  const transferEntriesRef = React.useRef<TransferEntry[]>([]);
  const markerRefs = React.useRef<L.Marker[]>([]);
  // Mirror of the hovered index so an async route fetch that resolves *while*
  // a card is hovered can apply the current hover styling to the new polyline.
  const hoveredIndexRef = React.useRef<number | null>(null);
  const themeRef = React.useRef(resolvedTheme);

  React.useEffect(() => {
    if (!containerRef.current || mapRef.current) {
      return;
    }

    const map = L.map(containerRef.current, {
      center: ST_GEORGE_CENTER,
      zoom: DEFAULT_ZOOM,
      scrollWheelZoom: true,
    });

    tileLayerRef.current = L.tileLayer(CARTO_TILE_URLS.light, {
      attribution: CARTO_ATTRIBUTION,
      maxZoom: 19,
      subdomains: "abcd",
    }).addTo(map);

    // Route lines sit under the markers so pins stay clickable; the marker layer
    // is added last so it paints on top.
    routeLayerRef.current = L.layerGroup().addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
      routeLayerRef.current = null;
      tileLayerRef.current = null;
    };
  }, []);

  React.useEffect(() => {
    tileLayerRef.current?.setUrl(CARTO_TILE_URLS[resolvedTheme]);
  }, [resolvedTheme]);

  React.useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    const routeLayer = routeLayerRef.current;

    if (!map || !layer || !routeLayer) {
      return;
    }

    layer.clearLayers();
    routeLayer.clearLayers();
    // Reset per-rebuild bookkeeping so stale entries/markers can't leak across
    // day/term changes or strict-mode double-invokes.
    transferEntriesRef.current = [];
    markerRefs.current = [];

    if (itinerary.markers.length === 0) {
      map.setView(faculty === "ERIN" ? [43.5497, -79.6636] : faculty === "SCAR" ? [43.785, -79.1876] : ST_GEORGE_CENTER, DEFAULT_ZOOM);
      return;
    }

    const path: L.LatLngExpression[] = [];

    itinerary.markers.forEach((marker) => {
      const position: L.LatLngExpression = [
        marker.coordinates.lat,
        marker.coordinates.lng,
      ];
      path.push(position);

      const leafletMarker = L.marker(position, { icon: buildMarkerIcon(marker) })
        .bindPopup(buildPopupHtml(marker))
        .on("popupopen", () => posthog.capture("map_marker_opened"))
        .addTo(layer);
      markerRefs.current.push(leafletMarker);
    });

    const bounds = L.latLngBounds(path as L.LatLngTuple[]);
    map.fitBounds(bounds, { padding: [48, 48], maxZoom: 17 });

    // Cancel any in-flight route fetches when the day/term (itinerary) changes.
    const controller = new AbortController();

    itinerary.transfers.forEach((transfer) => {
      const from: L.LatLngTuple = [transfer.from.coordinates.lat, transfer.from.coordinates.lng];
      const to: L.LatLngTuple = [transfer.to.coordinates.lat, transfer.to.coordinates.lng];

      // Immediate fallback: a dashed straight line while the real route loads (or
      // permanently, if the routing endpoint fails).
      const fallback = L.polyline([from, to], { dashArray: "6 8" }).addTo(routeLayer);

      const entry: TransferEntry = {
        severity: transfer.severity,
        fallbackLine: fallback,
        ...transferMarkerIndices(itinerary.markers, transfer),
      };
      transferEntriesRef.current.push(entry);

      if (transfer.walkMin === null) return;
      void fetchWalkRoute(transfer.from.buildingCode, transfer.to.buildingCode, controller.signal)
        .then((route) => {
          if (controller.signal.aborted || !route || route.coordinates.length < 2) {
            return;
          }

          // Upgrade to the solid, real walking geometry.
          routeLayer.removeLayer(fallback);
          entry.routeLine = L.polyline(route.coordinates as L.LatLngTuple[]).addTo(routeLayer);

          // Styles the new line, including for a card that's already hovered.
          applyHoverStyles(
            hoveredIndexRef.current,
            transferEntriesRef.current,
            markerRefs.current,
            routeLayer,
            themeRef.current,
          );
        })
        .catch(() => {
          // Keep the dashed fallback on any unexpected failure.
        });
    });

    // Style the new lines for the current hover state and theme.
    applyHoverStyles(
      hoveredIndexRef.current,
      transferEntriesRef.current,
      markerRefs.current,
      routeLayer,
      themeRef.current,
    );

    return () => {
      controller.abort();
    };
  }, [itinerary, posthog, faculty]);

  // Hover isolation and theme colours: deliberately separate from the route-fetch
  // effect so neither triggers a refetch or a layer rebuild. Restyles existing
  // polylines/markers imperatively.
  React.useEffect(() => {
    hoveredIndexRef.current = hoveredTransferIndex;
    themeRef.current = resolvedTheme;
    const routeLayer = routeLayerRef.current;

    if (!routeLayer) {
      return;
    }

    applyHoverStyles(
      hoveredTransferIndex,
      transferEntriesRef.current,
      markerRefs.current,
      routeLayer,
      resolvedTheme,
    );
  }, [hoveredTransferIndex, resolvedTheme]);

  return <div ref={containerRef} className="h-full w-full bg-background" />;
}

/**
 * Shows every transfer, or only the hovered one with its two endpoints. Each
 * line's visibility is set on every call, because the pointer can go straight
 * from one card to the next without passing through "nothing hovered".
 */
function applyHoverStyles(
  hoveredIndex: number | null,
  entries: readonly TransferEntry[],
  markers: readonly L.Marker[],
  routeLayer: L.LayerGroup,
  theme: ResolvedTheme,
): void {
  const hovered = hoveredIndex === null ? undefined : entries[hoveredIndex];

  entries.forEach((entry) => {
    // The real route replaces the dashed fallback once it has loaded.
    const line = entry.routeLine ?? entry.fallbackLine;
    const isHovered = entry === hovered;

    if (entry.routeLine) {
      routeLayer.removeLayer(entry.fallbackLine);
    }

    if (hovered && !isHovered) {
      routeLayer.removeLayer(line);
      return;
    }

    routeLayer.addLayer(line);
    line.setStyle({
      color: SEVERITY_COLORS[theme][entry.severity],
      weight: (entry.routeLine ? 4 : 3) + (isHovered ? 2 : 0),
      opacity: isHovered ? 1 : entry.routeLine ? 0.85 : 0.6,
    });
  });

  markers.forEach((marker, index) => {
    const isFaded =
      hovered && index !== hovered.fromMarkerIdx && index !== hovered.toMarkerIdx;
    marker.setOpacity(isFaded ? 0.3 : 1);
  });
}

function buildMarkerIcon(marker: ItineraryMarker): L.DivIcon {
  const color = marker.stops[0]?.color ?? "#2563eb";

  return L.divIcon({
    className: "",
    html: `<div style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:9999px;background:${color};color:#fff;font-size:13px;font-weight:600;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,0.35);">${marker.index}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

function buildPopupHtml(marker: ItineraryMarker): string {
  const buildingName = marker.buildingName
    ? `<div style="font-size:11px;color:#64748b;">${escapeHtml(marker.buildingName)}</div>`
    : "";
  const stops = marker.stops
    .map((stop) => {
      const time = `${millisofdayToHHMM(stop.startMillis)}–${millisofdayToHHMM(stop.endMillis)}`;

      return `<div style="margin-top:6px;">
        <div style="font-weight:600;">${escapeHtml(stop.courseCode)} · ${escapeHtml(stop.sectionName)}</div>
        <div style="color:#475569;">${escapeHtml(stop.room)}</div>
        <div style="color:#475569;">${time}</div>
      </div>`;
    })
    .join("");

  return `<div style="min-width:150px;">
    <div style="font-weight:600;">${escapeHtml(marker.buildingCode)}</div>
    ${buildingName}
    ${stops}
  </div>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

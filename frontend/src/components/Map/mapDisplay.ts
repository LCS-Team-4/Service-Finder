import type { Place } from '../../types/service.types';
import type { TrafficIncident } from '../../types/traffic.types';

// ===========================================================================
// DISPLAY BUDGET — the knobs that decide how much the map draws.
// Change these numbers to tune the trade-off between detail and speed.
// ===========================================================================

/** At this zoom and closer, services are drawn as individual pins. Below it they are grouped. */
export const INDIVIDUAL_PIN_ZOOM = 15;
/** Grouping grid size in screen pixels. Bigger = fewer, larger groups. */
export const CLUSTER_CELL_PX = 64;
/** Hard cap on individual pins at once (nearest to the map centre win). */
export const MAX_PINS_IN_VIEW = 150;

/** Below this zoom, traffic is not drawn at all. */
export const INCIDENT_MIN_ZOOM = 11;
/** From this zoom, traffic gets its full line drawn; below it, just a marker. */
export const INCIDENT_LINE_ZOOM = 13;
/** Max incidents drawn (most severe first) when zoomed out / zoomed in. */
export const MAX_INCIDENTS_LOW_ZOOM = 40;
export const MAX_INCIDENTS_HIGH_ZOOM = 80;

export interface ViewBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

// ===========================================================================
// Incident geometry parsing (moved here from LeafletMap so it can be cached)
// ===========================================================================

const GEOMETRY_CACHE_LIMIT = 3000;
const geometryCache = new Map<string, [number, number][]>();

const parseGeometryUncached = (geometry: unknown): [number, number][] => {
  if (geometry && typeof geometry === 'object' && 'coordinates' in geometry) {
    const coords = (geometry as { coordinates?: unknown }).coordinates;
    if (Array.isArray(coords)) {
      return coords.filter(
        (c): c is [number, number] =>
          Array.isArray(c) && c.length >= 2 &&
          typeof c[0] === 'number' && typeof c[1] === 'number',
      );
    }
  }
  if (typeof geometry !== 'string') return [];
  const wkt = geometry.match(/LINESTRING\s*\(([^)]+)\)/i);
  if (wkt) {
    return wkt[1].split(',').flatMap((pair) => {
      const [lng, lat] = pair.trim().split(/\s+/).map(Number);
      return Number.isFinite(lng) && Number.isFinite(lat) ? [[lng, lat] as [number, number]] : [];
    });
  }
  if (!/^[0-9a-f]+$/i.test(geometry) || geometry.length < 18) return [];
  const bytes = new Uint8Array(geometry.match(/.{2}/g)!.map((p) => parseInt(p, 16)));
  const littleEndian = bytes[0] === 1;
  const view = new DataView(bytes.buffer);
  const geometryType = view.getUint32(1, littleEndian);
  const baseType = geometryType & 0xff;
  let pointCountOffset = 5;
  if ((geometryType & 0x20000000) !== 0) pointCountOffset += 4;
  const coordinateOffset = pointCountOffset + 4;
  if (baseType !== 2 || bytes.length < coordinateOffset) return [];
  const pointCount = view.getUint32(pointCountOffset, littleEndian);
  if (pointCount > 10_000) return [];
  const coords: [number, number][] = [];
  for (let i = 0; i < pointCount; i++) {
    const offset = coordinateOffset + i * 16;
    if (offset + 16 > bytes.length) break;
    const lng = view.getFloat64(offset, littleEndian);
    const lat = view.getFloat64(offset + 8, littleEndian);
    if (Number.isFinite(lng) && Number.isFinite(lat)) coords.push([lng, lat]);
  }
  return coords;
};

/**
 * Parse a traffic incident's geometry into [lng, lat] pairs.
 * Handles GeoJSON, WKT "LINESTRING(...)" and PostGIS hex WKB.
 * String geometries are cached so the same incident isn't re-decoded on every
 * pan, zoom or filter change.
 */
export const parseIncidentGeometry = (geometry: unknown): [number, number][] => {
  if (typeof geometry !== 'string') return parseGeometryUncached(geometry);
  const hit = geometryCache.get(geometry);
  if (hit) return hit;
  const parsed = parseGeometryUncached(geometry);
  if (geometryCache.size >= GEOMETRY_CACHE_LIMIT) geometryCache.clear();
  geometryCache.set(geometry, parsed);
  return parsed;
};

// ===========================================================================
// Services: group when zoomed out, pins when zoomed in, always capped
// ===========================================================================

/** Web-Mercator world pixel position at a zoom level (same maths Leaflet uses). */
export function worldPixel(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const scale = 256 * 2 ** zoom;
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const sin = Math.sin((clamped * Math.PI) / 180);
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  };
}

export type PinItem = { kind: 'pin'; place: Place };
export type ClusterItem = {
  kind: 'cluster';
  lat: number;
  lng: number;
  count: number;
  bounds: [[number, number], [number, number]]; // [[south, west], [north, east]]
};
export type ServiceItem = PinItem | ClusterItem;

export interface ServiceViewResult {
  items: ServiceItem[];
  /** How many services fall inside the current view. */
  inView: number;
  /** How many map objects (pins + groups) will actually be drawn. */
  shown: number;
  clustered: boolean;
  capped: boolean;
}

export function buildServiceItems(
  places: Place[],
  zoom: number,
  bounds: ViewBounds,
  center: { lat: number; lng: number },
  selectedId: string | null,
): ServiceViewResult {
  const inView = places.filter(
    (p) => p.lat >= bounds.south && p.lat <= bounds.north && p.lng >= bounds.west && p.lng <= bounds.east,
  );

  // Zoomed in: individual pins, capped, nearest to centre first.
  if (zoom >= INDIVIDUAL_PIN_ZOOM) {
    let list = inView;
    let capped = false;
    if (list.length > MAX_PINS_IN_VIEW) {
      capped = true;
      const cosLat = Math.cos((center.lat * Math.PI) / 180);
      const d2 = (p: Place) => (p.lat - center.lat) ** 2 + ((p.lng - center.lng) * cosLat) ** 2;
      list = [...list].sort((a, b) => d2(a) - d2(b)).slice(0, MAX_PINS_IN_VIEW);
      if (selectedId && !list.some((p) => p.id === selectedId)) {
        const selected = inView.find((p) => p.id === selectedId);
        if (selected) list[list.length - 1] = selected;
      }
    }
    return {
      items: list.map((place) => ({ kind: 'pin', place }) as PinItem),
      inView: inView.length,
      shown: list.length,
      clustered: false,
      capped,
    };
  }

  // Zoomed out: bucket into a pixel grid. One member -> normal pin, many -> a group.
  const cells = new Map<string, Place[]>();
  for (const place of inView) {
    const { x, y } = worldPixel(place.lat, place.lng, zoom);
    const key = `${Math.floor(x / CLUSTER_CELL_PX)}:${Math.floor(y / CLUSTER_CELL_PX)}`;
    const bucket = cells.get(key);
    if (bucket) bucket.push(place);
    else cells.set(key, [place]);
  }

  const items: ServiceItem[] = [];
  let clustered = false;
  for (const members of cells.values()) {
    if (members.length === 1) {
      items.push({ kind: 'pin', place: members[0] });
      continue;
    }
    clustered = true;
    let latSum = 0;
    let lngSum = 0;
    let south = Infinity;
    let north = -Infinity;
    let west = Infinity;
    let east = -Infinity;
    for (const m of members) {
      latSum += m.lat;
      lngSum += m.lng;
      if (m.lat < south) south = m.lat;
      if (m.lat > north) north = m.lat;
      if (m.lng < west) west = m.lng;
      if (m.lng > east) east = m.lng;
    }
    items.push({
      kind: 'cluster',
      lat: latSum / members.length,
      lng: lngSum / members.length,
      count: members.length,
      bounds: [[south, west], [north, east]],
    });
  }

  return { items, inView: inView.length, shown: items.length, clustered, capped: false };
}

// ===========================================================================
// Traffic: nothing when zoomed far out, markers mid-zoom, lines when close;
// most severe first; capped; viewport-only
// ===========================================================================

export interface ParsedIncident {
  incident: TrafficIncident;
  coords: [number, number][]; // [lng, lat]
  mid: [number, number]; // [lng, lat]
  south: number;
  west: number;
  north: number;
  east: number;
}

const parsedIncidents = new WeakMap<TrafficIncident, ParsedIncident | null>();

function parseIncident(incident: TrafficIncident): ParsedIncident | null {
  if (parsedIncidents.has(incident)) return parsedIncidents.get(incident) ?? null;

  const coords = parseIncidentGeometry(incident.geometry);
  let result: ParsedIncident | null = null;
  if (coords.length >= 2) {
    let south = Infinity;
    let north = -Infinity;
    let west = Infinity;
    let east = -Infinity;
    for (const [lng, lat] of coords) {
      if (lat < south) south = lat;
      if (lat > north) north = lat;
      if (lng < west) west = lng;
      if (lng > east) east = lng;
    }
    result = { incident, coords, mid: coords[Math.floor(coords.length / 2)], south, west, north, east };
  }
  parsedIncidents.set(incident, result);
  return result;
}

const severity = (i: TrafficIncident) => (i.magnitude_of_delay ?? -1) * 1e7 + (i.delay_seconds ?? 0);

export interface IncidentViewResult {
  items: ParsedIncident[];
  inView: number;
  hiddenByZoom: boolean;
  capped: boolean;
  drawLines: boolean;
}

export function selectIncidentsInView(
  incidents: TrafficIncident[],
  zoom: number,
  bounds: ViewBounds,
): IncidentViewResult {
  if (zoom < INCIDENT_MIN_ZOOM) {
    return { items: [], inView: 0, hiddenByZoom: incidents.length > 0, capped: false, drawLines: false };
  }

  const visible: ParsedIncident[] = [];
  for (const incident of incidents) {
    const parsed = parseIncident(incident);
    if (!parsed) continue;
    if (
      parsed.north < bounds.south || parsed.south > bounds.north ||
      parsed.east < bounds.west || parsed.west > bounds.east
    ) continue;
    visible.push(parsed);
  }

  const drawLines = zoom >= INCIDENT_LINE_ZOOM;
  const limit = drawLines ? MAX_INCIDENTS_HIGH_ZOOM : MAX_INCIDENTS_LOW_ZOOM;
  const capped = visible.length > limit;
  const items = capped
    ? visible.sort((a, b) => severity(b.incident) - severity(a.incident)).slice(0, limit)
    : visible;

  return { items, inView: visible.length, hiddenByZoom: false, capped, drawLines };
}
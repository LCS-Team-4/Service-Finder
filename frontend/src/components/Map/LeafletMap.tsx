import { memo, useCallback, useEffect, useRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CarFront, Construction } from 'lucide-react';
import { CategoryIcon } from '../common/CategoryIcon';
import { categoryColor } from '../../utils/constants';
import type { Place } from '../../types/service.types';
import type { TrafficIncident } from '../../types/traffic.types';
import { buildServiceItems, selectIncidentsInView } from './mapDisplay';

// Home.tsx imports this from here, so keep the export.
export { parseIncidentGeometry } from './mapDisplay';

declare const L: any;

// Place names and incident descriptions come from users / third parties.
// Never put them into tooltip HTML unescaped.
const escapeHtml = (value: unknown) =>
  String(value ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );

type StatusMode = 'off' | 'hints' | 'counts';

type MapStats = {
  services: { inView: number; shown: number; clustered: boolean; capped: boolean } | null;
  incidents: {
    enabled: boolean;
    total: number;
    inView: number;
    shown: number;
    hiddenByZoom: boolean;
    capped: boolean;
  } | null;
};

interface LeafletMapProps {
  places: Place[];
  selected: Place | null;
  onSelect: (place: Place) => void;
  mapRef: React.MutableRefObject<any>;
  satellite: boolean;
  userLocation: { lat: number; lng: number; accuracy: number } | null;
  incidents: TrafficIncident[];
  /** Pre-computed route as [lat, lng] pairs (Home.tsx fetches it via the ORS proxy). */
  routePath?: [number, number][] | null;
  /** Zoom the map to fit the route when it is drawn. */
  fitRouteBounds?: boolean;
  /** Kept for older callers; no longer used (routing moved to Home.tsx). */
  routeTarget?: Place | null;
  onMapMoving?: (moving: boolean) => void;
  /** Draw service pins/groups. Default true. */
  showServices?: boolean;
  /** Draw traffic. Default true. */
  showIncidents?: boolean;
  /**
   * 'hints'  (default) – small note only when something is hidden or limited
   * 'counts'           – always show how many items are in view vs drawn (admin)
   * 'off'              – no note
   */
  statusMode?: StatusMode;
}

function LeafletMap({
  places,
  selected,
  onSelect,
  mapRef,
  satellite,
  userLocation,
  incidents,
  routePath = null,
  fitRouteBounds = false,
  onMapMoving,
  showServices = true,
  showIncidents = true,
  statusMode = 'hints',
}: LeafletMapProps) {
  const root = useRef<HTMLDivElement>(null);
  const layer = useRef<any>(null);
  const incidentLayer = useRef<any>(null);
  const tileLayer = useRef<any>(null);
  const userMarker = useRef<any>(null);
  const routeLine = useRef<any>(null);
  const lastRouteKey = useRef<string>('');
  const statusEl = useRef<HTMLDivElement | null>(null);
  const rafId = useRef<number | null>(null);

  const placesRef = useRef<Place[]>([]);
  const incidentsRef = useRef<TrafficIncident[]>([]);
  const onSelectRef = useRef(onSelect);
  const selectedRef = useRef<Place | null>(selected);
  const onMapMovingRef = useRef(onMapMoving);
  const showServicesRef = useRef(showServices);
  const showIncidentsRef = useRef(showIncidents);
  const statusModeRef = useRef<StatusMode>(statusMode);
  const statsRef = useRef<MapStats>({ services: null, incidents: null });

  // Icons are identical for every pin of a category — build each one once.
  const pinIconCache = useRef(new Map<string, any>());

  placesRef.current = places;
  incidentsRef.current = incidents;
  onSelectRef.current = onSelect;
  selectedRef.current = selected;
  onMapMovingRef.current = onMapMoving;
  showServicesRef.current = showServices;
  showIncidentsRef.current = showIncidents;
  statusModeRef.current = statusMode;

  const updateStatus = useCallback(() => {
    const el = statusEl.current;
    if (!el) return;

    const { services, incidents: inc } = statsRef.current;
    const mode = statusModeRef.current;
    const lines: string[] = [];

    if (mode !== 'off') {
      if (services) {
        if (mode === 'counts') {
          let line = `Services: ${services.inView} in view`;
          if (services.clustered) line += ' (grouped — zoom in for pins)';
          else if (services.capped) line += ` (showing nearest ${services.shown})`;
          lines.push(line);
        } else if (services.capped) {
          lines.push(`Showing the nearest ${services.shown} of ${services.inView} — zoom in to see the rest`);
        }
      }
      if (inc && inc.enabled) {
        if (inc.hiddenByZoom) {
          lines.push('Traffic hidden — zoom in to see incidents');
        } else if (inc.capped) {
          lines.push(`Traffic: ${inc.shown} most severe of ${inc.inView} in view`);
        } else if (mode === 'counts') {
          lines.push(`Traffic: ${inc.shown} in view`);
        }
      }
    }

    if (lines.length === 0) {
      el.style.display = 'none';
      return;
    }
    el.textContent = lines.join('  •  ');
    el.style.display = 'block';
  }, []);

  const renderMarkersInView = useCallback(() => {
    const map = mapRef.current;
    if (!map || !layer.current) return;

    layer.current.clearLayers();

    if (!showServicesRef.current) {
      statsRef.current.services = null;
      updateStatus();
      return;
    }

    const b = map.getBounds().pad(0.15);
    const c = map.getCenter();
    const result = buildServiceItems(
      placesRef.current,
      map.getZoom(),
      { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() },
      { lat: c.lat, lng: c.lng },
      selectedRef.current?.id ?? null,
    );

    for (const item of result.items) {
      if (item.kind === 'cluster') {
        const size = item.count < 10 ? 38 : item.count < 100 ? 44 : 52;
        const icon = L.divIcon({
          className: 'cape-cluster-wrap',
          html:
            `<div style="width:${size}px;height:${size}px;border-radius:50%;` +
            `background:#8b5a2b;color:#fff;border:3px solid #f3d9a4;` +
            `box-shadow:0 2px 6px rgba(0,0,0,.35);display:flex;align-items:center;` +
            `justify-content:center;font:700 ${size > 44 ? 15 : 13}px/1 'DM Sans',sans-serif;">` +
            `${item.count}</div>`,
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        });
        const marker = L.marker([item.lat, item.lng], { icon, zIndexOffset: 500 }).addTo(layer.current);
        marker.bindTooltip(`${item.count} services — click to zoom in`, {
          direction: 'top',
          offset: [0, -size / 2],
        });
        marker.on('click', () => {
          map.flyToBounds(item.bounds, { padding: [60, 60], maxZoom: 17, duration: 0.6 });
        });
        continue;
      }

      const place = item.place;
      let icon = pinIconCache.current.get(place.category);
      if (!icon) {
        const color = categoryColor(place.category);
        icon = L.divIcon({
          className: 'cape-marker-wrap',
          html: `<div class="cape-marker" style="--marker:${color}"><span>${renderToStaticMarkup(<CategoryIcon category={place.category} size={14} />)}</span></div>`,
          iconSize: [34, 42],
          iconAnchor: [17, 42],
        });
        pinIconCache.current.set(place.category, icon);
      }
      const marker = L.marker([place.lat, place.lng], { icon }).addTo(layer.current);
      marker.bindTooltip(
        `<strong>${escapeHtml(place.name)}</strong><br>${escapeHtml(place.category)}`,
        { direction: 'top', offset: [0, -38] },
      );
      marker.on('click', () => onSelectRef.current(place));
    }

    statsRef.current.services = {
      inView: result.inView,
      shown: result.shown,
      clustered: result.clustered,
      capped: result.capped,
    };
    updateStatus();
  }, [mapRef, updateStatus]);

  const renderIncidentsInView = useCallback(() => {
    const map = mapRef.current;
    if (!map || !incidentLayer.current) return;

    incidentLayer.current.clearLayers();

    if (!showIncidentsRef.current) {
      statsRef.current.incidents = null;
      updateStatus();
      return;
    }

    const b = map.getBounds().pad(0.1);
    const result = selectIncidentsInView(incidentsRef.current, map.getZoom(), {
      south: b.getSouth(),
      west: b.getWest(),
      north: b.getNorth(),
      east: b.getEast(),
    });

    for (const parsed of result.items) {
      const incident = parsed.incident;
      const isRoadWorks = incident.icon_category === 9;
      const color = isRoadWorks ? '#c56a24' : '#b5362d';

      if (result.drawLines) {
        L.polyline(parsed.coords.map(([lng, lat]) => [lat, lng]), {
          color,
          weight: 5,
          opacity: 0.82,
          dashArray: isRoadWorks ? '8 7' : undefined,
        }).addTo(incidentLayer.current);
      }

      const [lng, lat] = parsed.mid;
      const icon = L.divIcon({
        className: 'cape-marker-wrap',
        html: `<div class="cape-marker" style="--marker:${color}"><span>${renderToStaticMarkup(isRoadWorks ? <Construction size={14} strokeWidth={2.2} /> : <CarFront size={14} strokeWidth={2.2} />)}</span></div>`,
        iconSize: [34, 42],
        iconAnchor: [17, 42],
      });
      const marker = L.marker([lat, lng], { icon }).addTo(incidentLayer.current);
      const road = [incident.from_road, incident.to_road].filter(Boolean).join(' to ');
      marker.bindTooltip(
        `<strong>${isRoadWorks ? 'Road works' : 'Traffic incident'}</strong><br>${escapeHtml(incident.description ?? (road || 'Reported road event'))}`,
        { direction: 'top', offset: [0, -16] },
      );
    }

    statsRef.current.incidents = {
      enabled: true,
      total: incidentsRef.current.length,
      inView: result.inView,
      shown: result.items.length,
      hiddenByZoom: result.hiddenByZoom,
      capped: result.capped,
    };
    updateStatus();
  }, [mapRef, updateStatus]);

  // Pan/zoom fire several events in a row; draw at most once per frame.
  const scheduleRender = useCallback(() => {
    if (rafId.current !== null) return;
    rafId.current = requestAnimationFrame(() => {
      rafId.current = null;
      renderMarkersInView();
      renderIncidentsInView();
    });
  }, [renderMarkersInView, renderIncidentsInView]);

  // 1. Map setup
  useEffect(() => {
    if (!root.current || !L) return;
    // preferCanvas: traffic lines are painted on one canvas instead of one SVG node each.
    const map = L.map(root.current, { zoomControl: false, attributionControl: true, preferCanvas: true })
      .setView([-33.96, 18.5], 11);
    tileLayer.current = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap contributors',
    }).addTo(map);
    mapRef.current = map;
    layer.current = L.layerGroup().addTo(map);
    incidentLayer.current = L.layerGroup().addTo(map);

    // Small note in the corner explaining what is hidden / grouped.
    const StatusControl = L.Control.extend({
      onAdd() {
        const el = L.DomUtil.create('div', 'map-status-note') as HTMLDivElement;
        el.style.cssText =
          'display:none;background:rgba(255,248,235,.94);color:#5a3a1a;border:1px solid #c9a46a;' +
          "border-radius:6px;padding:5px 10px;font:500 12px/1.3 'DM Sans',sans-serif;" +
          'box-shadow:0 1px 4px rgba(0,0,0,.2);pointer-events:none;';
        statusEl.current = el;
        return el;
      },
    });
    new StatusControl({ position: 'bottomleft' }).addTo(map);

    // ResizeObserver keeps the map in sync with its container size.
    const ro = new ResizeObserver(() => map.invalidateSize());
    if (root.current) ro.observe(root.current);

    const onMoveStart = () => onMapMovingRef.current?.(true);
    const onMoveEnd = () => {
      onMapMovingRef.current?.(false);
      scheduleRender();
    };

    map.on('movestart', onMoveStart);
    map.on('zoomstart', onMoveStart);
    map.on('moveend', onMoveEnd);
    map.on('zoomend', onMoveEnd);

    return () => {
      if (rafId.current !== null) cancelAnimationFrame(rafId.current);
      rafId.current = null;
      ro.disconnect();
      map.off('movestart', onMoveStart);
      map.off('zoomstart', onMoveStart);
      map.off('moveend', onMoveEnd);
      map.off('zoomend', onMoveEnd);
      map.remove();
      statusEl.current = null;
    };
  }, [mapRef, scheduleRender]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !tileLayer.current) return;

    map.removeLayer(tileLayer.current);
    tileLayer.current = satellite
      ? L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
          maxZoom: 19,
          attribution: 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics',
        })
      : L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '© OpenStreetMap contributors',
        });
    tileLayer.current.addTo(map);
  }, [mapRef, satellite]);

  // 2. Re-render when the data or the layer switches change.
  // `selected` is deliberately not a dependency: clicking a marker must not rebuild the layer.
  useEffect(() => {
    renderMarkersInView();
  }, [places, showServices, renderMarkersInView]);

  useEffect(() => {
    renderIncidentsInView();
  }, [incidents, showIncidents, renderIncidentsInView]);

  useEffect(() => {
    updateStatus();
  }, [statusMode, updateStatus]);

  // 3. Center on user once
  const hasCenteredOnUser = useRef(false);
  useEffect(() => {
    if (!userLocation || !mapRef.current) return;
    if (hasCenteredOnUser.current) return;
    hasCenteredOnUser.current = true;
    mapRef.current.flyTo([userLocation.lat, userLocation.lng], 14, {
      animate: true,
      duration: 0.8,
    });
  }, [userLocation, mapRef]);

  // 4. Live user marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !L) return;
    if (!userLocation) {
      if (userMarker.current) {
        map.removeLayer(userMarker.current);
        userMarker.current = null;
      }
      return;
    }
    const { lat, lng } = userLocation;
    if (!userMarker.current) {
      const icon = L.divIcon({
        className: 'user-location-wrap',
        html: '<span class="user-location-pulse"></span><span class="user-location-dot"></span>',
        iconSize: [20, 20],
        iconAnchor: [10, 10],
      });
      userMarker.current = L.marker([lat, lng], { icon, zIndexOffset: 1000 }).addTo(map);
    } else {
      userMarker.current.setLatLng([lat, lng]);
    }
  }, [userLocation, mapRef]);

  // 5. Draw the route Home.tsx computed
  // This component no longer fetches OSRM. Home.tsx handles that.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !L) return;

    if (!routePath || routePath.length < 2) {
      if (routeLine.current) {
        map.removeLayer(routeLine.current);
        routeLine.current = null;
      }
      lastRouteKey.current = '';
      return;
    }

    // Only redraw if the path actually changed
    const key = `${routePath.length}|${routePath[0][0].toFixed(4)},${routePath[0][1].toFixed(4)}|${routePath[routePath.length - 1][0].toFixed(4)},${routePath[routePath.length - 1][1].toFixed(4)}`;
    if (key === lastRouteKey.current && routeLine.current) {
      if (fitRouteBounds) {
        map.fitBounds(routePath as [number, number][], { padding: [50, 50] });
      }
      return;
    }
    lastRouteKey.current = key;

    if (!routeLine.current) {
      routeLine.current = L.polyline(routePath, {
        color: '#1f9450',
        weight: 5,
        opacity: 0.9,
        lineJoin: 'round',
        lineCap: 'round',
      }).addTo(map);
    } else {
      routeLine.current.setLatLngs(routePath);
    }

    if (fitRouteBounds) {
      map.fitBounds(routePath as [number, number][], { padding: [50, 50] });
    }
  }, [routePath, fitRouteBounds, mapRef]);


  return <div className="leaflet-map" ref={root} />;
}

export default memo(LeafletMap);

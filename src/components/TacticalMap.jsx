import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Circle,
  CircleMarker,
  GeoJSON,
  MapContainer,
  Pane,
  Polygon,
  Polyline,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  ArrowUpRight,
  Crosshair,
  Flame,
  Layers,
  LocateFixed,
  Minus,
  Plus,
} from 'lucide-react';

import {
  geoBounds,
  geoCenter,
  gridCellsToGeoJson,
  gridToBounds,
  gridToLatLon,
  latLonToGrid,
  pathToLatLngs,
} from '../utils/geoMapper.js';

const FUEL_FILL = {
  eucalyptus: '#4d5928',
  shola: '#0d3823',
  grassland: '#233d2b',
  water: '#155e75',
  safe_exit: '#166534',
};

const FIRE_STYLE = { color: 'transparent', weight: 0, fillColor: '#ef4444', fillOpacity: 0.42 };
const EMBER_STYLE = { color: 'transparent', weight: 0, fillColor: '#fbbf24', fillOpacity: 0.38 };
const TRAP_STYLE = {
  color: '#fde047',
  weight: 1,
  fillColor: '#f59e0b',
  fillOpacity: 0.34,
  dashArray: '3 3',
};
const FIRELINE_STYLE = {
  color: '#f8fafc',
  weight: 4,
  opacity: 0.92,
  dashArray: '9 6',
  className: 'vr-fireline',
};

/** Choose a label side per sector so clustered unit labels do not collide. */
function squadLabelPlacement(sector) {
  const key = String(sector || '').toUpperCase();
  if (key === 'NW-FLANK' || key === 'S-RIDGE' || key === 'E-WATER') {
    return { direction: 'left', offset: [-11, 0] };
  }
  return { direction: 'right', offset: [11, 0] };
}

function cross(o, a, b) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function convexHull(points) {
  if (!Array.isArray(points) || points.length <= 2) return points || [];
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Parallel diagonal hatch lines clipped to a convex hull (grid coordinates).
 * Gives the fireline zone the hatched look from the tactical mockup while
 * staying derived from the real fireline points.
 */
function hatchSegments(hull) {
  if (!Array.isArray(hull) || hull.length < 3) return [];
  let minSum = Infinity;
  let maxSum = -Infinity;
  hull.forEach((point) => {
    const sum = point.x + point.y;
    if (sum < minSum) minSum = sum;
    if (sum > maxSum) maxSum = sum;
  });
  const segments = [];
  for (let c = Math.floor(minSum) + 0.5; c < maxSum; c += 1) {
    const hits = [];
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i];
      const b = hull[(i + 1) % hull.length];
      const sa = a.x + a.y - c;
      const sb = b.x + b.y - c;
      if ((sa < 0 && sb > 0) || (sa > 0 && sb < 0)) {
        const t = sa / (sa - sb);
        hits.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    }
    if (hits.length >= 2) {
      hits.sort((p, q) => p.x - q.x);
      segments.push([hits[0], hits[hits.length - 1]]);
    }
  }
  return segments;
}

/** Keep Leaflet's internal size in sync when the inspector collapses/expands. */
function MapAutoResize() {
  const map = useMap();
  useEffect(() => {
    const container = map.getContainer();
    if (!container || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      map.invalidateSize({ pan: false });
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [map]);
  return null;
}

function toDms(value, positive, negative) {
  const dir = value >= 0 ? positive : negative;
  const totalSeconds = Math.round(Math.abs(value) * 3600);
  const deg = Math.floor(totalSeconds / 3600);
  const min = Math.floor((totalSeconds % 3600) / 60);
  const sec = totalSeconds % 60;
  return `${deg}°${String(min).padStart(2, '0')}'${String(sec).padStart(2, '0')}"${dir}`;
}

function formatDms(lat, lon) {
  return `${toDms(lat, 'N', 'S')}, ${toDms(lon, 'E', 'W')}`;
}

/**
 * Fit the Leaflet viewport to the Mudumalai-04 sector once the map is ready.
 * `useMap()` is a Hook, so it must be called at the top level of a React
 * component rendered inside <MapContainer> (never inside useEffect).
 */
function FitSector({ bounds }) {
  const map = useMap();
  useEffect(() => {
    map.invalidateSize({ pan: false });
    map.fitBounds(bounds, { padding: [14, 14], animate: false });
  }, [map, bounds]);
  return null;
}

/**
 * Translate map clicks into grid cells. Rendered inside <MapContainer> so
 * `useMapEvents()` runs during render in a valid React component.
 */
function ClickHandler({ onClick }) {
  useMapEvents({
    click(evt) {
      if (!onClick) return;
      const cell = latLonToGrid(evt.latlng.lat, evt.latlng.lng);
      if (cell) onClick(cell);
    },
  });
  return null;
}

/** Compute a human-readable Leaflet scale bar from the current zoom level. */
function ScaleTracker({ onScaleChange }) {
  const map = useMap();
  useEffect(() => {
    let active = true;
    const update = () => {
      if (!active) return;
      const zoom = map.getZoom();
      const center = map.getCenter();
      const metersPerPixel =
        (156543.03392 * Math.cos((center.lat * Math.PI) / 180)) / Math.pow(2, zoom);
      if (!Number.isFinite(metersPerPixel) || metersPerPixel <= 0) return;
      const targetMeters = metersPerPixel * 90;
      const steps = [25, 50, 100, 200, 250, 500, 1000, 2000, 4000];
      let meters = steps[0];
      let bestDiff = Infinity;
      steps.forEach((step) => {
        const diff = Math.abs(step - targetMeters);
        if (diff < bestDiff) {
          bestDiff = diff;
          meters = step;
        }
      });
      onScaleChange({
        label: meters >= 1000 ? `${meters / 1000}km` : `${meters}m`,
        width: Math.max(36, Math.min(150, Math.round(meters / metersPerPixel))),
      });
    };
    update();
    map.whenReady(update);
    map.on('zoomend', update);
    map.on('moveend', update);
    return () => {
      active = false;
      map.off('zoomend', update);
      map.off('moveend', update);
    };
  }, [map, onScaleChange]);
  return null;
}

/** Update the coordinate readout directly (avoids re-rendering the map layers). */
function CoordTracker({ coordsRef, fallback }) {
  useEffect(() => {
    if (coordsRef.current) coordsRef.current.textContent = fallback;
  }, [coordsRef, fallback]);

  useMapEvents({
    mousemove(evt) {
      if (coordsRef.current) {
        coordsRef.current.textContent = formatDms(evt.latlng.lat, evt.latlng.lng);
      }
    },
    mouseout() {
      if (coordsRef.current) coordsRef.current.textContent = fallback;
    },
  });
  return null;
}

function buildContourSegments(grid, levels) {
  const segments = [];
  const size = grid?.length ?? 0;
  if (size < 2) return segments;
  for (const level of levels) {
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const e00 = grid[y] && grid[y][x] ? grid[y][x].elevation : 0;
        const e10 = grid[y] && grid[y][x + 1] ? grid[y][x + 1].elevation : 0;
        const e11 = grid[y + 1] && grid[y + 1][x + 1] ? grid[y + 1][x + 1].elevation : 0;
        const e01 = grid[y + 1] && grid[y + 1][x] ? grid[y + 1][x].elevation : 0;
        const corners = [
          { x, y, e: e00 },
          { x: x + 1, y, e: e10 },
          { x: x + 1, y: y + 1, e: e11 },
          { x, y: y + 1, e: e01 },
        ];
        const crossings = [];
        for (let i = 0; i < 4; i++) {
          const a = corners[i];
          const b = corners[(i + 1) % 4];
          const da = a.e - level;
          const db = b.e - level;
          if ((da < 0 && db >= 0) || (da >= 0 && db < 0)) {
            const t = da === db ? 0.5 : Math.abs(da) / (Math.abs(da) + Math.abs(db));
            crossings.push({
              x: a.x + (b.x - a.x) * t,
              y: a.y + (b.y - a.y) * t,
            });
          }
        }
        for (let i = 0; i + 1 < crossings.length; i += 2) {
          const p = crossings[i];
          const q = crossings[i + 1];
          segments.push([gridToLatLon(p.x, p.y), gridToLatLon(q.x, q.y)]);
        }
      }
    }
  }
  return segments;
}

function heatmapToGeoJson(size, layer, threshold) {
  const features = [];
  if (!Array.isArray(layer)) return { type: 'FeatureCollection', features };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < (layer[y]?.length ?? 0); x++) {
      const value = layer[y] && layer[y][x] ? layer[y][x] : 0;
      if (value < threshold) continue;
      const [[south, west], [north, east]] = gridToBounds(x, y, size);
      features.push({
        type: 'Feature',
        properties: { x, y, value },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [west, south],
              [east, south],
              [east, north],
              [west, north],
              [west, south],
            ],
          ],
        },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

export default function TacticalMap({
  grid,
  safeRoute = [],
  deploymentPlan = null,
  autonomous = null,
  heatmap = null,
  forecastHeatmap = null,
  incidents = [],
  dataMode = 'simulation',
  rangerPos,
  fireOrigin,
  onMoveRanger,
  onSetFireOrigin,
  interactionMode = 'move',
  onInteractionModeChange = null,
  simKey = '',
  selectedSquadId = '',
  fogMode = false,
  safetyStatus = 'UNKNOWN',
  safetyMarginMinutes = null,
  estimatedEvacuationTimeMinutes = null,
  estimatedFireArrivalMinutes = null,
  tacticalChrome = false,
}) {
  const [legendOpen, setLegendOpen] = useState(false);
  const [scaleInfo, setScaleInfo] = useState({ label: '500m', width: 72 });
  const mapRef = useRef(null);
  const coordsRef = useRef(null);

  const center = useMemo(() => geoCenter(), []);
  const bounds = useMemo(() => geoBounds(), []);
  const initialCoords = useMemo(() => formatDms(center[0], center[1]), [center]);
  const canvasRenderer = useMemo(() => L.canvas(), []);

  const fireline = deploymentPlan?.fireline || [];
  const squads = deploymentPlan?.squads || [];
  const tankers = deploymentPlan?.tankers || [];
  const drones = autonomous?.drones || [];
  const fogSectors = (autonomous?.fogSectors || []).filter((sector) => sector.strength > 0.2);

  const fireCells = useMemo(
    () =>
      gridCellsToGeoJson(grid, (c) => c && c.fuel !== 'water' && c.fireRisk > 0.18),
    [grid],
  );
  const emberCells = useMemo(
    () =>
      gridCellsToGeoJson(
        grid,
        (c) => c && c.emberRisk > 0.28 && c.fireRisk <= 0.6 && c.fuel !== 'water' && c.fuel !== 'shola',
      ),
    [grid],
  );
  const trapCells = useMemo(() => gridCellsToGeoJson(grid, (c) => c && c.isTrap), [grid]);
  const terrainCells = useMemo(() => gridCellsToGeoJson(grid, () => true), [grid]);
  const nnBurnCells = useMemo(
    () => heatmapToGeoJson(grid.length, heatmap?.burn, 0.2),
    [grid.length, heatmap],
  );
  const nnEmberCells = useMemo(
    () => heatmapToGeoJson(grid.length, heatmap?.ember, 0.24),
    [grid.length, heatmap],
  );
  const forecastCells = useMemo(
    () => heatmapToGeoJson(grid.length, forecastHeatmap, 0.35),
    [grid.length, forecastHeatmap],
  );
  const contourSegments = useMemo(
    () =>
      buildContourSegments(grid, [1960, 2000, 2040, 2080, 2120, 2160, 2200, 2240, 2280, 2320]),
    [grid],
  );
  const firelineHullGrid = useMemo(() => {
    if (!fireline.length) return [];
    const seen = new Set();
    const unique = [];
    fireline.forEach((point) => {
      const key = `${point.x},${point.y}`;
      if (!seen.has(key)) {
        seen.add(key);
        unique.push({ x: point.x, y: point.y });
      }
    });
    return convexHull(unique);
  }, [fireline]);
  const firelineHull = useMemo(
    () => firelineHullGrid.map((point) => gridToLatLon(point.x, point.y)),
    [firelineHullGrid],
  );
  const firelineHatch = useMemo(() => hatchSegments(firelineHullGrid), [firelineHullGrid]);
  const firelineHullKey = useMemo(
    () => firelineHullGrid.map((point) => `${point.x},${point.y}`).join('|'),
    [firelineHullGrid],
  );

  const handleScaleChange = useCallback((next) => {
    setScaleInfo((prev) =>
      prev.label === next.label && prev.width === next.width ? prev : next,
    );
  }, []);
  const handleZoomIn = useCallback(() => {
    mapRef.current?.zoomIn();
  }, []);
  const handleZoomOut = useCallback(() => {
    mapRef.current?.zoomOut();
  }, []);
  const handleLocate = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    if (rangerPos) {
      map.flyTo(gridToLatLon(rangerPos.x, rangerPos.y), Math.max(map.getZoom(), 15), {
        animate: true,
        duration: 0.5,
      });
    } else {
      map.fitBounds(bounds, { padding: [20, 20], animate: true });
    }
  }, [bounds, rangerPos]);

  const revision = simKey || `cells-${grid.length}-${fireCells.features.length}`;
  const safePath = pathToLatLngs(safeRoute);
  const safetyTone =
    safetyStatus === 'SAFE'
      ? 'safe'
      : safetyStatus === 'WARNING'
        ? 'warn'
        : safetyStatus === 'UNSAFE'
          ? 'danger'
          : 'unknown';

  const legendItems = [
    ...(dataMode === 'real'
      ? [
          { color: '#a855f7', label: 'Predicted occurrence' },
          { color: '#dc2626', label: 'Observed incident' },
        ]
      : []),
    { color: '#fb923c', label: 'NN Burn Heatmap' },
    { color: '#ef4444', label: 'Fire Spread' },
    { color: '#fbbf24', label: 'Ember / Trap' },
    { color: '#f0abfc', label: 'Drone Path / Scan Cone' },
    { color: '#8b7a2c', label: 'Eucalyptus Fuel' },
    { color: '#116b45', label: 'Damp Shola Barrier' },
    { color: 'rgba(226,232,240,0.35)', label: 'SRTM Elevation Contour' },
    { color: '#22d3ee', label: 'Water / Tanker (Road Node)' },
    { color: '#f8fafc', label: 'Containment Fireline' },
    { color: '#38bdf8', label: 'Deployment Route' },
    { color: '#4ade80', label: 'A* Escape Route' },
  ];

  return (
    <div className={`vr-map-shell ${tacticalChrome ? 'vr-map-shell--tactical' : ''}`}>
      {!tacticalChrome && (
        <div className="vr-map-status">
          <span className="vr-map-status__offline">
            {dataMode === 'real'
              ? 'REAL DATA • OBSERVED INCIDENTS + PREDICTED HEATMAP • OFFLINE VECTOR TERRAIN'
              : 'SIMULATION • LOCAL NN HEATMAP • ZERO EXTERNAL TILES'}
          </span>
          <span>
            {fogMode
              ? 'HOUR 12: DENSE FOG / COMMS BLACKOUT'
              : `CLICK MAP: ${interactionMode === 'fire' ? 'SET IGNITION' : 'MOVE LEAD'}`}
          </span>
          <span
            className={`vr-map-status__safety vr-map-status__safety--${safetyTone}`}
          >
            <span className="status-dot" style={{ marginRight: 6 }} />
            ROUTE SAFETY: {safetyStatus}
            {safetyMarginMinutes != null && ` (margin: ${safetyMarginMinutes.toFixed(1)}min)`}
          </span>
        </div>
      )}

      <MapContainer
        ref={mapRef}
        center={center}
        zoom={14}
        minZoom={8}
        maxZoom={18}
        zoomSnap={0.25}
        zoomDelta={0.5}
        className="vr-leaflet-map"
        zoomControl={!tacticalChrome}
        scrollWheelZoom
        attributionControl={false}
      >
        <FitSector bounds={bounds} />
        <MapAutoResize />
        {tacticalChrome && <ScaleTracker onScaleChange={handleScaleChange} />}
        {tacticalChrome && <CoordTracker coordsRef={coordsRef} fallback={initialCoords} />}

        <Pane name="terrain" style={{ zIndex: 350 }}>
          <GeoJSON
            key={`terrain-${revision}`}
            data={terrainCells}
            renderer={canvasRenderer}
            style={(feature) => ({
              color: 'rgba(190, 215, 195, 0.09)',
              weight: 0.5,
              fillColor: FUEL_FILL[feature.properties.fuel] || '#475569',
              fillOpacity:
                feature.properties.fuel === 'water'
                  ? 0.36
                  : feature.properties.fuel === 'safe_exit'
                    ? 0.26
                    : feature.properties.fuel === 'shola'
                      ? 0.44
                      : feature.properties.fuel === 'grassland'
                        ? 0.26
                        : 0.32,
            })}
          />
        </Pane>

        <Pane name="elevation-contours" style={{ zIndex: 365 }}>
          {contourSegments.map((segment, index) => (
            <Polyline
              key={`contour-${revision}-${index}`}
              positions={segment}
              interactive={false}
              pathOptions={{
                color: 'rgba(206, 228, 206, 0.4)',
                weight: 1,
                opacity: 0.62,
                className: 'vr-elevation-contour',
              }}
            />
          ))}
        </Pane>

        <Pane name="nn-heatmap" style={{ zIndex: 385 }}>
          <GeoJSON
            key={`nn-burn-${revision}`}
            data={nnBurnCells}
            renderer={canvasRenderer}
            style={(feature) => ({
              color: 'transparent',
              weight: 0,
              fillColor: '#fb923c',
              fillOpacity: tacticalChrome
                ? 0.025 + Math.min(0.2, feature.properties.value * 0.2)
                : 0.06 + Math.min(0.34, feature.properties.value * 0.36),
            })}
          />
          <GeoJSON
            key={`nn-ember-${revision}`}
            data={nnEmberCells}
            renderer={canvasRenderer}
            style={(feature) => ({
              color: 'transparent',
              weight: 0,
              fillColor: '#fde047',
              fillOpacity: tacticalChrome
                ? 0.02 + Math.min(0.16, feature.properties.value * 0.18)
                : 0.05 + Math.min(0.3, feature.properties.value * 0.32),
            })}
          />
        </Pane>

        {forecastCells.features.length > 0 && (
          <Pane name="forecast" style={{ zIndex: 390 }}>
            <GeoJSON
              key={`forecast-${revision}`}
              data={forecastCells}
              renderer={canvasRenderer}
              style={(feature) => ({
                color: 'transparent',
                weight: 0,
                fillColor: feature.properties.value >= 0.75 ? '#ef4444' : '#a855f7',
                fillOpacity: tacticalChrome
                  ? 0.03 + Math.min(0.2, feature.properties.value * 0.2)
                  : 0.08 + Math.min(0.4, feature.properties.value * 0.42),
              })}
            >
              <Tooltip>
                Predicted occurrence {Math.round(feature.properties.value * 100)}% • cell{' '}
                {feature.properties.x},{feature.properties.y}
              </Tooltip>
            </GeoJSON>
          </Pane>
        )}

        <Pane name="fog" style={{ zIndex: 400 }}>
          {fogSectors.map((sector) => (
            <Circle
              key={sector.id}
              center={gridToLatLon(sector.x, sector.y)}
              radius={sector.radius * 100}
              pathOptions={{
                color: 'rgba(226,232,240,0.55)',
                weight: 1,
                fillColor: '#cbd5e1',
                fillOpacity: 0.14 + sector.strength * 0.12,
                dashArray: '4 6',
              }}
            >
              <Tooltip>Fog sector {sector.id} • information gain priority</Tooltip>
            </Circle>
          ))}
        </Pane>

        <Pane name="fire-overlay" style={{ zIndex: 410 }}>
          <GeoJSON
            key={`fire-${revision}`}
            data={fireCells}
            renderer={canvasRenderer}
            style={() => FIRE_STYLE}
          />
          <GeoJSON
            key={`ember-${revision}`}
            data={emberCells}
            renderer={canvasRenderer}
            style={() => EMBER_STYLE}
          />
          <GeoJSON
            key={`trap-${revision}`}
            data={trapCells}
            renderer={canvasRenderer}
            style={() => TRAP_STYLE}
          />
        </Pane>

        {tacticalChrome && fireline.length > 0 && (
          <Pane name="fireline-sector" style={{ zIndex: 425 }}>
            {firelineHull.length >= 3 ? (
              <>
                <Polygon
                  key={`fireline-hull-${firelineHullKey}`}
                  positions={firelineHull}
                  pathOptions={{
                    color: '#ef4444',
                    weight: 2.4,
                    opacity: 0.92,
                    fillColor: '#ef4444',
                    fillOpacity: 0.18,
                    className: 'vr-fireline-polygon',
                  }}
                >
                  <Tooltip
                    permanent
                    direction="top"
                    offset={[0, -28]}
                    className="vr-fireline-label"
                    interactive={false}
                  >
                    <span className="vr-fireline-label__body">
                      <span>FIRELINE · ACTIVE</span>
                      <span>SECTOR 4</span>
                    </span>
                  </Tooltip>
                </Polygon>
                {firelineHatch.map((segment, index) => (
                  <Polyline
                    key={`fireline-hatch-${firelineHullKey}-${index}`}
                    positions={segment.map((point) => gridToLatLon(point.x, point.y))}
                    interactive={false}
                    pathOptions={{
                      color: '#f87171',
                      weight: 1,
                      opacity: 0.44,
                      className: 'vr-fireline-hatch',
                    }}
                  />
                ))}
              </>
            ) : firelineHull.length === 2 ? (
              <Polyline
                positions={firelineHull}
                pathOptions={{ color: '#ef4444', weight: 3, opacity: 0.9 }}
              />
            ) : null}
          </Pane>
        )}

        <Pane name="routes" style={{ zIndex: 430 }}>
          {safePath.length > 1 && (
            <Polyline
              positions={safePath}
              pathOptions={{ color: '#4ade80', weight: 6, opacity: 0.88, className: 'vr-safe-route' }}
            />
          )}

          {drones.map((drone) => (
            <React.Fragment key={`drone-scan-${drone.id}-${revision}`}>
              <Circle
                center={gridToLatLon(drone.position.x, drone.position.y)}
                radius={190}
                interactive={false}
                pathOptions={{
                  color: drone.color,
                  weight: 1.1,
                  opacity: 0.4,
                  fillColor: drone.color,
                  fillOpacity: 0.04,
                  dashArray: '3 6',
                  className: 'vr-drone-scan-cone',
                }}
              />
              <Polyline
                positions={pathToLatLngs(drone.path)}
                pathOptions={{
                  color: drone.color,
                  weight: 2.4,
                  opacity: 0.92,
                  dashArray: '2 7',
                  className: 'vr-drone-route',
                }}
              />
            </React.Fragment>
          ))}

          {!tacticalChrome && fireline.length > 1 && (
            <Polyline
              positions={fireline.map((p) => gridToLatLon(p.x, p.y))}
              pathOptions={FIRELINE_STYLE}
            />
          )}

          {squads.map((squad) => {
            const route = squad.deploymentPath || [];
            const escape = squad.escapeRoute || [];
            const active = squad.squadId === selectedSquadId;
            return (
              <React.Fragment key={squad.squadId}>
                {route.length > 1 && (
                  <Polyline
                    positions={pathToLatLngs(route)}
                    pathOptions={{
                      color: '#38bdf8',
                      weight: active ? 5 : 3,
                      opacity: active ? 0.95 : 0.7,
                      dashArray: '3 8',
                      className: 'vr-deploy-route',
                    }}
                  />
                )}
                {escape.length > 1 && (
                  <Polyline
                    positions={pathToLatLngs(escape)}
                    pathOptions={{
                      color: '#22c55e',
                      weight: active ? 5 : 3,
                      opacity: active ? 0.95 : 0.72,
                      dashArray: '2 7',
                      className: 'vr-escape-route',
                    }}
                  />
                )}
              </React.Fragment>
            );
          })}

          {tankers.map((tanker, index) => (
            <CircleMarker
              key={tanker.id || `tanker-${index}`}
              center={gridToLatLon(tanker.x, tanker.y)}
              radius={tacticalChrome ? 6 : 8}
              pathOptions={{
                color: tacticalChrome ? '#dbeafe' : '#cffafe',
                fillColor: '#3b82f6',
                fillOpacity: 0.95,
                weight: tacticalChrome ? 1.6 : 2,
                className: 'vr-tanker-marker',
              }}
            >
              {tacticalChrome ? (
                <Tooltip
                  permanent
                  direction={index === 0 ? 'right' : 'bottom'}
                  offset={index === 0 ? [11, -4] : [0, 12]}
                  className="vr-unit-label"
                  interactive={false}
                >
                  <span className="vr-unit-label__body">
                    <strong>Water Tanker</strong>
                    <small>WT-0{index + 1}</small>
                  </span>
                </Tooltip>
              ) : (
                <Tooltip>
                  {tanker.name} • nearest crew {tanker.nearestCrewMeters || 'n/a'}
                </Tooltip>
              )}
            </CircleMarker>
          ))}

          {!tacticalChrome &&
            fireline.map((p, index) => (
              <CircleMarker
                key={`fireline-${revision}-${index}`}
                center={gridToLatLon(p.x, p.y)}
                radius={4}
                pathOptions={{
                  color: '#fecaca',
                  fillColor: '#ef4444',
                  fillOpacity: 0.92,
                  weight: 1,
                }}
              >
                <Tooltip>
                  {p.anchored ? 'Barrier-anchored fireline' : 'Cut fireline'} ({p.x}, {p.y})
                </Tooltip>
              </CircleMarker>
            ))}
        </Pane>

        <Pane name="units" style={{ zIndex: 450 }}>
          {squads.map((squad) => {
            const active = squad.squadId === selectedSquadId;
            const labelPlacement = squadLabelPlacement(squad.sector);
            return (
              <CircleMarker
                key={`squad-${squad.squadId}`}
                center={gridToLatLon(squad.position.x, squad.position.y)}
                radius={tacticalChrome ? (active ? 7 : 6) : active ? 10 : 7}
                pathOptions={
                  tacticalChrome
                    ? {
                        color: active ? '#5fe3f2' : '#0b1220',
                        fillColor: '#f8fafc',
                        fillOpacity: 1,
                        weight: active ? 2.6 : 1.8,
                        className: active
                          ? 'vr-squad-marker vr-squad-marker--active'
                          : 'vr-squad-marker',
                      }
                    : {
                        color: active ? '#fff7ed' : '#dcfce7',
                        fillColor: active ? '#f97316' : '#22c55e',
                        fillOpacity: 1,
                        weight: 2,
                        className: active
                          ? 'vr-squad-marker vr-squad-marker--active'
                          : 'vr-squad-marker',
                      }
                }
              >
                {tacticalChrome ? (
                  <Tooltip
                    permanent
                    direction={labelPlacement.direction}
                    offset={labelPlacement.offset}
                    className="vr-unit-label"
                    interactive={false}
                  >
                    <span className="vr-unit-label__body">
                      <strong>{squad.squadId}</strong>
                      <small>{squad.sector}</small>
                    </span>
                  </Tooltip>
                ) : (
                  <Tooltip permanent={active} direction="top" offset={[0, -8]}>
                    {squad.squadId} • {squad.sector}
                  </Tooltip>
                )}
              </CircleMarker>
            );
          })}
          {drones.map((drone) => {
            return (
              <CircleMarker
                key={`drone-${drone.id}-${revision}`}
                center={gridToLatLon(drone.position.x, drone.position.y)}
                radius={6}
                pathOptions={{
                  color: '#fdf4ff',
                  fillColor: drone.color,
                  fillOpacity: 1,
                  weight: 2,
                  className: 'vr-drone-marker',
                }}
              >
                <Tooltip>
                  {drone.callsign} • {drone.status} • battery {drone.battery}% • info gain{' '}
                  {drone.infoGain}
                </Tooltip>
              </CircleMarker>
            );
          })}
          {incidents.map((incident) => (
            <CircleMarker
              key={incident.incident_id}
              center={[incident.latitude, incident.longitude]}
              radius={8}
              pathOptions={{
                color: '#fee2e2',
                fillColor: '#dc2626',
                fillOpacity: 0.9,
                weight: 2,
                className: 'vr-incident-marker',
              }}
            >
              <Tooltip>
                OBSERVED • {incident.source} • {incident.incident_id} •{' '}
                {new Date(incident.observed_at).toLocaleString()}
              </Tooltip>
            </CircleMarker>
          ))}
          {fireOrigin && (
            <CircleMarker
              center={gridToLatLon(fireOrigin.x, fireOrigin.y)}
              radius={tacticalChrome ? 5 : 10}
              pathOptions={{
                color: tacticalChrome ? '#7c2d12' : '#fed7aa',
                fillColor: '#f97316',
                fillOpacity: 1,
                weight: 2,
              }}
            >
              <Tooltip>FIRE ORIGIN ({fireOrigin.x}, {fireOrigin.y})</Tooltip>
            </CircleMarker>
          )}
          {rangerPos && (
            <CircleMarker
              center={gridToLatLon(rangerPos.x, rangerPos.y)}
              radius={tacticalChrome ? 6 : 8}
              pathOptions={
                tacticalChrome
                  ? {
                      color: '#0b1220',
                      fillColor: '#cbd5e1',
                      fillOpacity: 1,
                      weight: 1.5,
                      className: 'vr-op-marker',
                    }
                  : {
                      color: '#dbeafe',
                      fillColor: '#3b82f6',
                      fillOpacity: 1,
                      weight: 2,
                    }
              }
            >
              {tacticalChrome ? (
                <Tooltip
                  permanent
                  direction="right"
                  offset={[11, 0]}
                  className="vr-unit-label"
                  interactive={false}
                >
                  <span className="vr-unit-label__body">
                    <strong>Observation Post</strong>
                    <small>OP-02</small>
                  </span>
                </Tooltip>
              ) : (
                <Tooltip>
                  LEAD / RANGER ({rangerPos.x}, {rangerPos.y})
                </Tooltip>
              )}
            </CircleMarker>
          )}
        </Pane>

        <ClickHandler onClick={interactionMode === 'fire' ? onSetFireOrigin : onMoveRanger} />
      </MapContainer>

      {tacticalChrome ? (
        <>
          <div className="vr-map-hud">
            <div className="vr-map-hud__left">
              <span className={`vr-map-chip ${dataMode === 'real' ? 'vr-map-chip--real' : ''}`}>
                {dataMode === 'real' ? 'REAL DATA • OBSERVED + PREDICTED' : 'SIMULATION • LOCAL TWIN'}
              </span>
              {fogMode && <span className="vr-map-chip vr-map-chip--warn">FOG / COMMS BLACKOUT</span>}
              <div className="vr-map-mode" role="group" aria-label="Map click mode">
                <button
                  type="button"
                  className={`vr-map-mode__btn ${interactionMode === 'move' ? 'is-active' : ''}`}
                  onClick={() => onInteractionModeChange?.('move')}
                  title="Click map to move the lead / observation post"
                >
                  <Crosshair size={13} aria-hidden="true" /> Move lead
                </button>
                <button
                  type="button"
                  className={`vr-map-mode__btn ${interactionMode === 'fire' ? 'is-active' : ''}`}
                  onClick={() => onInteractionModeChange?.('fire')}
                  title="Click map to set fire ignition"
                >
                  <Flame size={13} aria-hidden="true" /> Set ignition
                </button>
              </div>
            </div>
            <span className={`vr-map-safety vr-map-safety--${safetyTone}`}>
              <span className="status-dot" aria-hidden="true" />
              ROUTE SAFETY: {safetyStatus}
              {safetyMarginMinutes != null && ` (margin: ${safetyMarginMinutes.toFixed(1)}min)`}
            </span>
          </div>

          <div className="vr-map-controls">
            {legendOpen && (
              <div className="vr-map-legend vr-map-legend--panel" aria-label="Map legend">
                {legendItems.map((item) => (
                  <Legend key={item.label} color={item.color} label={item.label} />
                ))}
              </div>
            )}
            <div className="vr-map-controls__row">
              <button
                type="button"
                className={`vr-map-btn ${legendOpen ? 'is-active' : ''}`}
                onClick={() => setLegendOpen((value) => !value)}
                aria-expanded={legendOpen}
              >
                <Layers size={14} aria-hidden="true" /> Legend
              </button>
              <div className="vr-map-zoomgroup" role="group" aria-label="Map controls">
                <button
                  type="button"
                  className="vr-map-btn vr-map-btn--icon"
                  onClick={handleZoomIn}
                  aria-label="Zoom in"
                  title="Zoom in"
                >
                  <Plus size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="vr-map-btn vr-map-btn--icon"
                  onClick={handleZoomOut}
                  aria-label="Zoom out"
                  title="Zoom out"
                >
                  <Minus size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="vr-map-btn vr-map-btn--icon"
                  onClick={handleLocate}
                  aria-label="Center on observation post"
                  title="Center on observation post"
                >
                  <LocateFixed size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>

          <div className="vr-map-instruments">
            <ArrowUpRight
              className="vr-map-north"
              size={24}
              strokeWidth={1.8}
              aria-label="North arrow"
            />
            <div className="vr-map-scale">
              <span className="vr-map-scale__label">{scaleInfo.label}</span>
              <span className="vr-map-scale__bar" style={{ width: `${scaleInfo.width}px` }} />
            </div>
            <div className="vr-map-coords" ref={coordsRef}>
              {initialCoords}
            </div>
          </div>
        </>
      ) : (
        <div className="vr-map-legend" aria-label="Map legend">
          {legendItems.map((item) => (
            <Legend key={item.label} color={item.color} label={item.label} />
          ))}
        </div>
      )}
    </div>
  );
}

function Legend({ color, label }) {
  return (
    <div className="vr-legend-row">
      <span className="legend-swatch" style={{ background: color }} />
      <span>{label}</span>
    </div>
  );
}

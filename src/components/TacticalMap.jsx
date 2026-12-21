import React, { useEffect, useMemo } from 'react';
import {
  Circle,
  CircleMarker,
  GeoJSON,
  MapContainer,
  Pane,
  Polyline,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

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
  eucalyptus: 'rgba(138, 128, 48, 0.20)',
  shola: 'rgba(16, 92, 58, 0.22)',
  grassland: 'rgba(52, 72, 58, 0.16)',
  water: 'rgba(34, 211, 238, 0.42)',
  safe_exit: 'rgba(34, 197, 94, 0.40)',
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

function FitSector({ bounds }) {
  const map = useMap();
  useEffect(() => {
    map.fitBounds(bounds, { padding: [14, 14], animate: false });
  }, [map, bounds]);
  return null;
}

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

/** Build lightweight marching-squares elevation contour segments from the grid. */
function buildContourSegments(grid, levels) {
  const segments = [];
  const size = grid?.length ?? 0;
  if (size < 2) return segments;

  for (const level of levels) {
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const e00 = grid[y][x]?.elevation ?? 0;
        const e10 = grid[y][x + 1]?.elevation ?? 0;
        const e11 = grid[y + 1][x + 1]?.elevation ?? 0;
        const e01 = grid[y + 1][x]?.elevation ?? 0;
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
          segments.push([
            gridToLatLon(p.x, p.y, size),
            gridToLatLon(q.x, q.y, size),
          ]);
        }
      }
    }
  }
  return segments;
}

/** Convert a probability layer into local polygons for the offline NN heatmap. */
function heatmapToGeoJson(size, layer, threshold) {
  const features = [];
  if (!Array.isArray(layer)) return { type: 'FeatureCollection', features };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < (layer[y]?.length ?? 0); x++) {
      const value = layer[y][x] ?? 0;
      if (value < threshold) continue;
      const [[south, west], [north, east]] = gridToBounds(x, y, size);
      features.push({
        type: 'Feature',
        properties: { x, y, value },
        geometry: {
          type: 'Polygon',
          coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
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
  simKey = '',
  selectedSquadId = '',
  fogMode = false,
  safetyStatus = 'UNKNOWN',
  safetyMarginMinutes = null,
  estimatedEvacuationTimeMinutes = null,
  estimatedFireArrivalMinutes = null,
}) {
  const center = useMemo(() => geoCenter(), []);
  const bounds = useMemo(() => geoBounds(), []);
  const canvasRenderer = useMemo(() => L.canvas(), []);

  const fireCells = useMemo(
    () => gridCellsToGeoJson(grid, (c) => c.fireRisk > 0.18 && c.fuel !== 'water'),
    [grid],
  );
  const emberCells = useMemo(
    () => gridCellsToGeoJson(
      grid,
      (c) => c.emberRisk > 0.28 && c.fireRisk <= 0.6 && c.fuel !== 'water' && c.fuel !== 'shola',
    ),
    [grid],
  );
  const trapCells = useMemo(() => gridCellsToGeoJson(grid, (c) => c.isTrap), [grid]);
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
    () => buildContourSegments(grid, [1960, 2000, 2040, 2080, 2120, 2160, 2200, 2240, 2280, 2320]),
    [grid],
  );

  const revision = simKey || `cells-${grid.length}-${fireCells.features.length}`;
  const safePath = pathToLatLngs(safeRoute);
  const fireline = deploymentPlan?.fireline || [];
  const squads = deploymentPlan?.squads || [];
  const tankers = deploymentPlan?.tankers || [];
  const drones = autonomous?.drones || [];
  const fogSectors = (autonomous?.fogSectors || []).filter((sector) => sector.strength > 0.2);

  return (
    <div className="vr-map-shell">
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
        <span className={`vr-map-status__safety ${safetyStatus === 'SAFE' ? 'safety--safe' : safetyStatus === 'WARNING' ? 'safety--warn' : safetyStatus === 'UNSAFE' ? 'safety--danger' : 'safety--unknown'}`}>
          <span className="status-dot" style={{ marginRight: 6 }} />
          ROUTE SAFETY: {safetyStatus}
          {safetyMarginMinutes != null && ` (margin: ${safetyMarginMinutes.toFixed(1)}min)`}
        </span>
      </div>

      <MapContainer
        center={center}
        zoom={14}
        minZoom={13}
        maxZoom={17}
        className="vr-leaflet-map"
        scrollWheelZoom
        attributionControl={false}
      >
        <FitSector bounds={bounds} />

        <Pane name="terrain" style={{ zIndex: 350 }}>
          <GeoJSON
            key={`terrain-${revision}`}
            data={terrainCells}
            renderer={canvasRenderer}
            style={(feature) => ({
              color: 'rgba(148,163,184,0.10)',
              weight: 0.5,
              fillColor: FUEL_FILL[feature.properties.fuel] || 'rgba(100,116,139,0.12)',
              fillOpacity: feature.properties.fuel === 'water' || feature.properties.fuel === 'safe_exit' ? 0.55 : 0.42,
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
                color: 'rgba(226,232,240,0.22)',
                weight: 1,
                opacity: 0.55,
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
              fillOpacity: 0.06 + Math.min(0.34, feature.properties.value * 0.36),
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
              fillOpacity: 0.05 + Math.min(0.3, feature.properties.value * 0.32),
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
                fillOpacity: 0.08 + Math.min(0.4, feature.properties.value * 0.42),
              })}
            >
              <Tooltip>
                Predicted occurrence {Math.round(feature.properties.value * 100)}% • cell {feature.properties.x},{feature.properties.y}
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
                  weight: 1.2,
                  opacity: 0.55,
                  fillColor: drone.color,
                  fillOpacity: 0.08,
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

          {fireline.length > 1 && (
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
                      className: 'vr-escape-route',
                    }}
                  />
                )}
              </React.Fragment>
            );
          })}

          {tankers.map((tanker, index) => {
            const nearest = squads.reduce((best, squad) => {
              if (typeof squad.tankerDistanceMeters !== 'number') return best;
              return best === null || squad.tankerDistanceMeters < best ? squad.tankerDistanceMeters : best;
            }, null);
            return (
              <CircleMarker
                key={tanker.id || `tanker-${index}`}
                center={gridToLatLon(tanker.x, tanker.y)}
                radius={8}
                pathOptions={{
                  color: '#cffafe',
                  fillColor: '#22d3ee',
                  fillOpacity: 0.95,
                  weight: 2,
                  className: 'vr-tanker-marker',
                }}
              >
                <Tooltip>
                  {tanker.name} • nearest crew {nearest != null ? `${nearest} m` : 'n/a'}
                </Tooltip>
              </CircleMarker>
            );
          })}

          {fireline.map((p, index) => (
            <CircleMarker
              key={`fireline-${revision}-${index}`}
              center={gridToLatLon(p.x, p.y)}
              radius={4}
              pathOptions={{ color: '#f8fafc', fillColor: '#ef4444', fillOpacity: 0.92, weight: 1 }}
            >
              <Tooltip>{p.anchored ? 'Barrier-anchored fireline' : 'Cut fireline'} ({p.x}, {p.y})</Tooltip>
            </CircleMarker>
          ))}
        </Pane>

        <Pane name="units" style={{ zIndex: 450 }}>
          {squads.map((squad) => {
            const active = squad.squadId === selectedSquadId;
            return (
              <CircleMarker
                key={`squad-${squad.squadId}`}
                center={gridToLatLon(squad.position.x, squad.position.y)}
                radius={active ? 10 : 7}
                pathOptions={{
                  color: active ? '#fff7ed' : '#dcfce7',
                  fillColor: active ? '#f97316' : '#22c55e',
                  fillOpacity: 1,
                  weight: 2,
                  className: active ? 'vr-squad-marker vr-squad-marker--active' : 'vr-squad-marker',
                }}
              >
                <Tooltip permanent={active} direction="top" offset={[0, -8]}>
                  {squad.squadId} • {squad.sector}
                </Tooltip>
              </CircleMarker>
            );
          })}

          {drones.map((drone) => (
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
                {drone.callsign} • {drone.status} • battery {drone.battery}% • info gain {drone.infoGain}
              </Tooltip>
            </CircleMarker>
          ))}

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
                OBSERVED • {incident.source} • {incident.incident_id} • {new Date(incident.observed_at).toLocaleString()}
              </Tooltip>
            </CircleMarker>
          ))}

          {fireOrigin && (
            <CircleMarker
              center={gridToLatLon(fireOrigin.x, fireOrigin.y)}
              radius={10}
              pathOptions={{ color: '#fed7aa', fillColor: '#f97316', fillOpacity: 1, weight: 2 }}
            >
              <Tooltip>FIRE ORIGIN ({fireOrigin.x}, {fireOrigin.y})</Tooltip>
            </CircleMarker>
          )}

          {rangerPos && (
            <CircleMarker
              center={gridToLatLon(rangerPos.x, rangerPos.y)}
              radius={8}
              pathOptions={{ color: '#dbeafe', fillColor: '#3b82f6', fillOpacity: 1, weight: 2 }}
            >
              <Tooltip>LEAD / RANGER ({rangerPos.x}, {rangerPos.y})</Tooltip>
            </CircleMarker>
          )}
        </Pane>

        <ClickHandler onClick={interactionMode === 'fire' ? onSetFireOrigin : onMoveRanger} />
      </MapContainer>

      <div className="vr-map-legend" aria-label="Map legend">
        {dataMode === 'real' && <Legend color="#a855f7" label="Predicted occurrence" />}
        {dataMode === 'real' && <Legend color="#dc2626" label="Observed incident" />}
        <Legend color="#fb923c" label="NN burn heatmap" />
        <Legend color="#ef4444" label="Fire spread" />
        <Legend color="#fbbf24" label="Ember / trap" />
        <Legend color="#f0abfc" label="MARL drone path / scan cone" />
        <Legend color="#8b7a2c" label="Eucalyptus fuel" />
        <Legend color="#116b45" label="Damp shola barrier" />
        <Legend color="rgba(226,232,240,0.35)" label="Ooty elevation contour" />
        <Legend color="#22d3ee" label="Water / tanker (road node)" />
        <Legend color="#f8fafc" label="Containment fireline" />
        <Legend color="#38bdf8" label="Deployment route" />
        <Legend color="#4ade80" label="A* escape route" />
      </div>
    </div>
  );
}

function Legend({ color, label }) {
  return (
    <div className="vr-legend-row">
      <span className="legend-swatch" style={{ background: color, color }} />
      <span>{label}</span>
    </div>
  );
}

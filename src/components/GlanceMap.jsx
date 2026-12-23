import React, { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { PMTiles, Protocol } from 'pmtiles';
import { LIGHT, layers as basemapLayers } from '@protomaps/basemaps';

import { SECTOR_BBOX, gridToBounds, gridToLatLon } from '../utils/geoMapper.js';
import { SECTOR_ELEVATIONS } from '../data/sectorElevation.js';

const FIRE_THRESHOLD = 0.5;
const PMTILES_KEY = 'mudumalai-04';
const BASEMAP_SOURCE = 'basemap';
const HILLSHADE_PATH = 'map/hillshade/{z}/{x}/{y}.png';

let protocolInstance = null;
let pmtilesPromise = null;
let protocolRegistered = false;

function baseUrl(path = '') {
  const base = import.meta.env.BASE_URL || '/';
  return `${base}${path}`.replace(/([^:]\/)\/+/g, '$1');
}

class BufferedSource {
  constructor(buffer, key) {
    this.buffer = buffer;
    this.key = key;
  }

  getKey() {
    return this.key;
  }

  async getBytes(offset, length) {
    const start = Math.max(0, offset);
    const end = Math.min(this.buffer.byteLength, offset + length);
    return { data: this.buffer.slice(start, end) };
  }
}

function getProtocol() {
  if (!protocolInstance) protocolInstance = new Protocol();
  if (!protocolRegistered) {
    maplibregl.addProtocol('pmtiles', protocolInstance.tile);
    protocolRegistered = true;
  }
  return protocolInstance;
}

async function loadPmtilesArchive() {
  if (!pmtilesPromise) {
    pmtilesPromise = (async () => {
      const response = await fetch(baseUrl('map/mudumalai-04.pmtiles'));
      if (!response.ok) throw new Error(`PMTiles request failed (${response.status})`);
      const buffer = await response.arrayBuffer();
      const archive = new PMTiles(new BufferedSource(buffer, PMTILES_KEY));
      getProtocol().add(archive);
      return archive;
    })().catch((error) => {
      pmtilesPromise = null;
      throw error;
    });
  }
  return pmtilesPromise;
}

function canUseWebGL() {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

function emptyFeatureCollection() {
  return { type: 'FeatureCollection', features: [] };
}

function collectCells(grid, predicate) {
  const cells = [];
  if (!Array.isArray(grid)) return cells;
  for (let y = 0; y < grid.length; y += 1) {
    for (let x = 0; x < (grid[y]?.length ?? 0); x += 1) {
      const cell = grid[y][x];
      if (cell && predicate(cell, x, y)) cells.push({ x, y });
    }
  }
  return cells;
}

function cellsToFeatureCollection(cells) {
  return {
    type: 'FeatureCollection',
    features: cells.map(({ x, y }) => {
      const [[south, west], [north, east]] = gridToBounds(x, y);
      return {
        type: 'Feature',
        properties: { x, y },
        geometry: {
          type: 'Polygon',
          coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
        },
      };
    }),
  };
}

function cellsCentroid(cells) {
  if (!cells.length) return null;
  let latSum = 0;
  let lonSum = 0;
  for (const { x, y } of cells) {
    const [lat, lon] = gridToLatLon(x, y);
    latSum += lat;
    lonSum += lon;
  }
  return [lonSum / cells.length, latSum / cells.length];
}

function routeColor(routeResult) {
  if (routeResult?.safetyStatus === 'SAFE' && routeResult?.verified) return '#22c55e';
  if (routeResult?.safetyStatus === 'UNSAFE' || routeResult?.alertLevel === 'TRAP') return '#ef4444';
  if (routeResult?.safetyStatus === 'WARNING' || routeResult?.alertLevel === 'WARNING') return '#f59e0b';
  return '#94a3b8';
}

function buildStyle() {
  const baseLayers = basemapLayers(BASEMAP_SOURCE, LIGHT);
  const hillshadeLayer = {
    id: 'srtm_hillshade',
    type: 'raster',
    source: 'hillshade',
    paint: {
      'raster-opacity': 0.8,
      'raster-fade-duration': 0,
      'raster-resampling': 'linear',
    },
  };
  const waterRiverIndex = baseLayers.findIndex((layer) => layer.id === 'water_river');
  const insertAt = waterRiverIndex >= 0 ? waterRiverIndex + 1 : Math.min(baseLayers.length, 4);
  const vectorLayers = [
    ...baseLayers.slice(0, insertAt),
    hillshadeLayer,
    ...baseLayers.slice(insertAt),
  ];

  const [[south, west], [north, east]] = [
    [SECTOR_BBOX.minLat, SECTOR_BBOX.minLon],
    [SECTOR_BBOX.maxLat, SECTOR_BBOX.maxLon],
  ];

  return {
    version: 8,
    sources: {
      [BASEMAP_SOURCE]: {
        type: 'vector',
        url: `pmtiles://${PMTILES_KEY}`,
        attribution: '© OpenStreetMap contributors (ODbL) · Protomaps',
      },
      hillshade: {
        type: 'raster',
        tiles: [baseUrl(HILLSHADE_PATH)],
        tileSize: 256,
        minzoom: 11,
        maxzoom: 15,
        bounds: [west, south, east, north],
        attribution: 'Hillshade: NASA SRTM',
      },
      sector_outline: {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: [[west, south], [east, south], [east, north], [west, north], [west, south]],
          },
        },
      },
      fire_plus30: { type: 'geojson', data: emptyFeatureCollection() },
      fire_now: { type: 'geojson', data: emptyFeatureCollection() },
      route: { type: 'geojson', data: emptyFeatureCollection() },
    },
    layers: [
      ...vectorLayers,
      {
        id: 'fire_plus30',
        type: 'fill',
        source: 'fire_plus30',
        paint: {
          'fill-color': '#f59e0b',
          'fill-opacity': 0.42,
        },
      },
      {
        id: 'fire_now',
        type: 'fill',
        source: 'fire_now',
        paint: {
          'fill-color': '#ef4444',
          'fill-opacity': 0.64,
        },
      },
      {
        id: 'sector_outline',
        type: 'line',
        source: 'sector_outline',
        paint: {
          'line-color': '#0f172a',
          'line-width': 1.5,
          'line-opacity': 0.55,
          'line-dasharray': [2, 2],
        },
      },
      {
        id: 'route-casing',
        type: 'line',
        source: 'route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#f8fafc',
          'line-width': 8,
          'line-opacity': 0.9,
        },
      },
      {
        id: 'route-line',
        type: 'line',
        source: 'route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#22c55e',
          'line-width': 5,
          'line-opacity': 1,
        },
      },
    ],
  };
}

function bearingToCardinal(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const normalized = (((Number(deg) || 0) % 360) + 360) % 360;
  return dirs[Math.round(normalized / 45) % 8];
}

function deriveVerdict(routeResult) {
  const status = routeResult?.safetyStatus || 'UNKNOWN';
  const verified = Boolean(routeResult?.verified);
  if (verified && status === 'SAFE') {
    return { tone: 'safe', label: 'SAFE ROUTE', sub: 'Verified to safe point' };
  }
  if (status === 'UNSAFE' || routeResult?.alertLevel === 'TRAP') {
    return { tone: 'danger', label: 'ROUTE UNSAFE', sub: 'Do not follow this line' };
  }
  if (routeResult?.targetType === 'water') {
    return { tone: 'warn', label: 'WATER REFUGE', sub: 'Secondary refuge • unverified' };
  }
  if (status === 'WARNING' || routeResult?.alertLevel === 'WARNING') {
    return { tone: 'warn', label: 'CAUTION ROUTE', sub: 'Low fire-arrival margin' };
  }
  return { tone: 'neutral', label: 'NO VERIFIED ROUTE', sub: 'Safety status unknown' };
}

function FallbackGlanceMap({ fireNowGrid, firePlus30Grid, rangerPos, routeResult }) {
  const terrain = useMemo(() => {
    const cells = [];
    for (let y = 0; y < SECTOR_ELEVATIONS.length; y += 1) {
      for (let x = 0; x < SECTOR_ELEVATIONS[y].length; x += 1) {
        const e = SECTOR_ELEVATIONS[y][x];
        const east = SECTOR_ELEVATIONS[y]?.[x + 1] ?? e;
        const south = SECTOR_ELEVATIONS[y + 1]?.[x] ?? e;
        const relief = (east - e) - (south - e);
        const t = Math.max(0, Math.min(1, (e - 900) / 300));
        const light = Math.max(9, Math.min(46, 15 + t * 18 + relief * 0.16));
        const hue = 128 - t * 28;
        cells.push(
          <rect
            key={`t-${x}-${y}`}
            x={x * 10}
            y={y * 10}
            width={10.4}
            height={10.4}
            fill={`hsl(${hue.toFixed(0)} 30% ${light.toFixed(1)}%)`}
          />,
        );
      }
    }
    return cells;
  }, []);

  const nowCells = useMemo(
    () => collectCells(fireNowGrid, (c) => c.fireRisk >= FIRE_THRESHOLD),
    [fireNowGrid],
  );
  const plus30Cells = useMemo(
    () =>
      collectCells(
        firePlus30Grid,
        (c, x, y) =>
          c.fireRisk >= FIRE_THRESHOLD && !((fireNowGrid?.[y]?.[x]?.fireRisk ?? 0) >= FIRE_THRESHOLD),
      ),
    [fireNowGrid, firePlus30Grid],
  );

  const routePath = Array.isArray(routeResult?.path) ? routeResult.path : [];
  const routePoints = routePath.map(([x, y]) => `${x * 10 + 5},${y * 10 + 5}`).join(' ');
  const color = routeColor(routeResult);
  const destination = routePath.length > 1 ? routePath[routePath.length - 1] : null;
  const [rangerLat, rangerLon] = gridToLatLon(rangerPos.x, rangerPos.y);
  const rangerX = ((rangerLon - SECTOR_BBOX.minLon) / (SECTOR_BBOX.maxLon - SECTOR_BBOX.minLon)) * 400;
  const rangerY = ((SECTOR_BBOX.maxLat - rangerLat) / (SECTOR_BBOX.maxLat - SECTOR_BBOX.minLat)) * 400;

  return (
    <svg
      className="glance-map__fallback"
      viewBox="0 0 400 400"
      preserveAspectRatio="xMidYMid slice"
      role="img"
      aria-label="Offline Mudumalai-04 terrain schematic with fire perimeters, escape route and ranger position"
      data-testid="glance-map-fallback"
    >
      <g>{terrain}</g>
      <g fill="#f59e0b" fillOpacity="0.5">
        {plus30Cells.map(({ x, y }) => (
          <rect key={`f30-${x}-${y}`} x={x * 10} y={y * 10} width={10.4} height={10.4} />
        ))}
      </g>
      <g fill="#ef4444" fillOpacity="0.72">
        {nowCells.map(({ x, y }) => (
          <rect key={`fn-${x}-${y}`} x={x * 10} y={y * 10} width={10.4} height={10.4} />
        ))}
      </g>
      {routePoints && (
        <>
          <polyline
            points={routePoints}
            fill="none"
            stroke="#f8fafc"
            strokeWidth="8"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.9"
          />
          <polyline
            points={routePoints}
            fill="none"
            stroke={color}
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {destination && (
        <g>
          <circle
            cx={destination[0] * 10 + 5}
            cy={destination[1] * 10 + 5}
            r="8"
            fill={routeResult?.targetType === 'water' ? '#22d3ee' : '#22c55e'}
            stroke="#f8fafc"
            strokeWidth="2.5"
          />
          <circle
            cx={destination[0] * 10 + 5}
            cy={destination[1] * 10 + 5}
            r="2.6"
            fill="#052e16"
          />
        </g>
      )}
      <g>
        <circle cx={rangerX} cy={rangerY} r="9" fill="#3b82f6" stroke="#f8fafc" strokeWidth="3" />
        <circle cx={rangerX} cy={rangerY} r="3" fill="#f8fafc" />
        <text
          x={Math.min(370, Math.max(30, rangerX))}
          y={Math.max(16, rangerY - 14)}
          textAnchor="middle"
          fontSize="13"
          fontWeight="800"
          fill="#f8fafc"
          stroke="#020617"
          strokeWidth="3"
          paintOrder="stroke"
        >
          YOU
        </text>
      </g>
    </svg>
  );
}

export default function GlanceMap({
  fireNowGrid,
  firePlus30Grid,
  rangerPos,
  routeResult,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markersRef = useRef([]);
  const [mapMode, setMapMode] = useState(() => (canUseWebGL() ? 'loading' : 'fallback'));
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    if (mapMode !== 'loading') return undefined;
    let cancelled = false;
    let map = null;

    (async () => {
      try {
        await loadPmtilesArchive();
        if (cancelled || !containerRef.current) return;
        map = new maplibregl.Map({
          container: containerRef.current,
          style: buildStyle(),
          center: [
            (SECTOR_BBOX.minLon + SECTOR_BBOX.maxLon) / 2,
            (SECTOR_BBOX.minLat + SECTOR_BBOX.maxLat) / 2,
          ],
          zoom: 14.1,
          minZoom: 12.5,
          maxZoom: 16.5,
          attributionControl: false,
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
          renderWorldCopies: false,
        });
        mapRef.current = map;
        map.on('load', () => {
          if (cancelled) return;
          map.fitBounds(
            [
              [SECTOR_BBOX.minLon, SECTOR_BBOX.minLat],
              [SECTOR_BBOX.maxLon, SECTOR_BBOX.maxLat],
            ],
            { padding: 12, duration: 0, maxZoom: 15.2 },
          );
          setMapMode('ready');
          setMapReady(true);
        });
        map.on('error', (event) => {
          // Tile errors are non-fatal; the SVG fallback is only used when the
          // map cannot initialise at all (no WebGL / missing archive).
          if (event?.error) {
            // Keep console quiet in normal offline use unless debugging.
          }
        });
      } catch {
        if (!cancelled) {
          setMapReady(false);
          setMapMode('fallback');
        }
      }
    })();

    return () => {
      cancelled = true;
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      if (map) map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, [mapMode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return undefined;

    const nowCells = collectCells(fireNowGrid, (cell) => cell.fireRisk >= FIRE_THRESHOLD);
    const plus30Cells = collectCells(
      firePlus30Grid,
      (cell, x, y) =>
        cell.fireRisk >= FIRE_THRESHOLD &&
        !((fireNowGrid?.[y]?.[x]?.fireRisk ?? 0) >= FIRE_THRESHOLD),
    );

    map.getSource('fire_now')?.setData(cellsToFeatureCollection(nowCells));
    map.getSource('fire_plus30')?.setData(cellsToFeatureCollection(plus30Cells));

    const path = Array.isArray(routeResult?.path) ? routeResult.path : [];
    const routeCoords = path.map(([x, y]) => {
      const [lat, lon] = gridToLatLon(x, y);
      return [lon, lat];
    });
    map.getSource('route')?.setData({
      type: 'FeatureCollection',
      features:
        routeCoords.length > 1
          ? [
              {
                type: 'Feature',
                properties: {},
                geometry: { type: 'LineString', coordinates: routeCoords },
              },
            ]
          : [],
    });
    if (map.getLayer('route-line')) {
      map.setPaintProperty('route-line', 'line-color', routeColor(routeResult));
    }

    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = [];

    const addMarker = (lngLat, element, options = {}) => {
      const marker = new maplibregl.Marker({ element, anchor: 'center', ...options })
        .setLngLat(lngLat)
        .addTo(map);
      markersRef.current.push(marker);
      return marker;
    };

    const createTag = (text, modifier, dataset) => {
      const el = document.createElement('div');
      el.className = `glance-map-tag glance-map-tag--${modifier}`;
      el.dataset.marker = dataset;
      el.textContent = text;
      return el;
    };

    const nowCentroid = cellsCentroid(nowCells);
    if (nowCentroid) addMarker(nowCentroid, createTag('FIRE NOW', 'fire-now', 'fire-now'));
    const plusCentroid = cellsCentroid(plus30Cells);
    if (plusCentroid) addMarker(plusCentroid, createTag('FIRE +30 MIN', 'fire-plus30', 'fire-plus30'));

    if (rangerPos) {
      const el = document.createElement('div');
      el.className = 'glance-map-marker glance-map-marker--you';
      el.dataset.marker = 'ranger';
      el.innerHTML =
        '<span class="glance-map-marker__dot"></span><span class="glance-map-marker__label">YOU</span>';
      const [lat, lon] = gridToLatLon(rangerPos.x, rangerPos.y);
      addMarker([lon, lat], el);
    }

    const destination = path.length > 1 ? path[path.length - 1] : null;
    if (destination && routeResult?.targetType !== 'none') {
      const el = document.createElement('div');
      const isWater = routeResult?.targetType === 'water';
      const verifiedSafePoint = Boolean(routeResult?.verified);
      el.className = `glance-map-marker glance-map-marker--${
        verifiedSafePoint ? 'safe' : isWater ? 'water' : 'exit'
      }`;
      el.dataset.marker = 'safe-point';
      const label = verifiedSafePoint
        ? 'SAFE POINT'
        : isWater
          ? 'WATER REFUGE'
          : 'ROAD EXIT';
      el.innerHTML = `<span class="glance-map-marker__dot"></span><span class="glance-map-marker__label">${label}</span>`;
      const [lat, lon] = gridToLatLon(destination[0], destination[1]);
      addMarker([lon, lat], el);
    }

    return undefined;
  }, [mapReady, fireNowGrid, firePlus30Grid, rangerPos, routeResult]);

  const verdict = deriveVerdict(routeResult);
  const bearing = Math.round(routeResult?.nextBearing ?? 0);
  const distance = Math.round(routeResult?.distanceMeters ?? 0);
  const eta =
    routeResult?.estimatedEvacuationTimeMinutes != null
      ? Math.round(routeResult.estimatedEvacuationTimeMinutes)
      : null;

  return (
    <div className="glance-map" data-testid="glance-map" data-verdict={verdict.tone}>
      {mapMode !== 'fallback' && (
        <div ref={containerRef} className="glance-map__canvas" aria-label="Mudumalai-04 offline tactical map" />
      )}
      {mapMode === 'fallback' && (
        <FallbackGlanceMap
          fireNowGrid={fireNowGrid}
          firePlus30Grid={firePlus30Grid}
          rangerPos={rangerPos}
          routeResult={routeResult}
        />
      )}
      {mapMode === 'loading' && (
        <div className="glance-map__loading" role="status">
          Loading offline map…
        </div>
      )}
      {mapMode === 'ready' && routeResult && (
        <div className="glance-map__scale" aria-hidden="true">
          {bearing}° {bearingToCardinal(bearing)} · {distance} m
          {eta != null ? ` · ~${eta} min` : ''}
        </div>
      )}
    </div>
  );
}

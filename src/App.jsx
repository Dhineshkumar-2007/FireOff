import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './index.css';

import TacticalMap from './components/TacticalMap.jsx';
import GlanceHud from './components/GlanceHud.jsx';
import { CommandBar, NavTabs } from './components/CommandBar.jsx';
import Dpad from './components/Dpad.jsx';

import { createNilgiriGrid, GRID_SIZE } from './data/nilgiriGrid.js';
import { simulateFire } from './engine/firePhysics.js';
import { findSafeRoute } from './engine/safeRouter.js';
import { parseFsiSms } from './utils/smsParser.js';
import { triggerRangerAlert } from './utils/alerts.js';

const DEFAULT_SMS = 'FSI Fire Alert: Lat 11.4102, Lon 76.6950, Nilgiris North';
const DEFAULT_FIRE_ORIGIN = { x: 20, y: 28 };
const DEFAULT_RANGER_POS = { x: 20, y: 15 };

const SMS_PRESETS = [
  {
    id: 'chimney',
    name: 'Canyon Chimney Ignition',
    meta: 'Upper-middle ravine • steep flank entrapment risk',
    text: 'FSI Fire Alert: Lat 11.4195, Lon 76.6950, Canyon Chimney Ignition, Nilgiris North',
  },
  {
    id: 'ridge',
    name: 'Eucalyptus Ridge Wind Surge',
    meta: 'Western volatile flank • high ember spotting',
    text: 'FSI Fire Alert: Lat 11.4150, Lon 76.6818, Eucalyptus Ridge Wind Surge, Nilgiris West',
  },
  {
    id: 'shola',
    name: 'Shola Valley Edge',
    meta: 'Eastern damp cloud-forest boundary • slow burn',
    text: 'FSI Fire Alert: Lat 11.3995, Lon 76.7100, Shola Valley Edge, Nilgiris East',
  },
];

const TRAP_ALERT_COOLDOWN_MS = 8000;

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function clampPos(pos, size) {
  const max = Math.max(0, size - 1);
  return {
    x: clamp(Math.round(pos?.x ?? 0), 0, max),
    y: clamp(Math.round(pos?.y ?? 0), 0, max),
  };
}

function cellAt(grid, x, y) {
  if (!grid || y < 0 || y >= grid.length || x < 0 || x >= (grid[0]?.length ?? 0)) return null;
  return grid[y][x];
}

function bearingLabel(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round((((Number(deg) || 0) % 360) + 360) % 360 / 45) % 8];
}

function kpiTone(value) {
  if (value > 0) return 'danger';
  return 'ok';
}

export default function App() {
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [activeTab, setActiveTab] = useState('tactical');
  const [interactionMode, setInteractionMode] = useState('move'); // 'move' | 'fire'
  const [simDockCollapsed, setSimDockCollapsed] = useState(false);

  const [smsText, setSmsText] = useState(DEFAULT_SMS);
  const [lastSmsResult, setLastSmsResult] = useState(null);
  const [pendingSmsOrigin, setPendingSmsOrigin] = useState(null);

  const [minutes, setMinutes] = useState(45);
  const [windSpeed, setWindSpeed] = useState(25);
  const [windDeg, setWindDeg] = useState(0);

  const [fireOrigin, setFireOrigin] = useState(DEFAULT_FIRE_ORIGIN);
  const [rangerPos, setRangerPos] = useState(DEFAULT_RANGER_POS);
  const [lastAlert, setLastAlert] = useState(null);
  const [toast, setToast] = useState(null);

  const lastTrapAlertAtRef = useRef(0);
  const previousAlertLevelRef = useRef(null);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const baseGrid = useMemo(() => createNilgiriGrid(), []);

  const grid = useMemo(
    () => simulateFire(baseGrid, fireOrigin, windDeg, windSpeed, minutes),
    [baseGrid, fireOrigin, windDeg, windSpeed, minutes],
  );

  const routeResult = useMemo(() => findSafeRoute(grid, rangerPos), [grid, rangerPos]);
  const { path: safeRoute, nextBearing, distanceMeters, alertLevel, targetType } = routeResult;

  const telemetry = useMemo(() => {
    let burningCells = 0;
    let emberZones = 0;
    let trapCells = 0;
    for (let y = 0; y < grid.length; y++) {
      for (let x = 0; x < grid[y].length; x++) {
        const cell = grid[y][x];
        if (cell.fireRisk > 0.6) burningCells++;
        if (cell.emberRisk > 0.3) emberZones++;
        if (cell.isTrap) trapCells++;
      }
    }
    // 100m x 100m = 10,000 m2 = 1 hectare per cell.
    return {
      burningHectares: burningCells,
      emberZones,
      trapCells,
      routeDistanceMeters: distanceMeters,
      targetType,
    };
  }, [grid, distanceMeters, targetType]);

  const rangerCell = cellAt(grid, rangerPos.x, rangerPos.y);
  const fireOriginCell = cellAt(baseGrid, fireOrigin.x, fireOrigin.y);

  const showToast = useCallback((message, tone = 'info') => {
    setToast({ message, tone, id: Date.now() + Math.random() });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const id = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(id);
  }, [toast]);

  const fireAlert = useCallback((level, opts = {}) => {
    const result = triggerRangerAlert(level, nextBearing, distanceMeters, opts);
    setLastAlert(result);
    return result;
  }, [nextBearing, distanceMeters]);

  const handleSos = useCallback(() => {
    const result = fireAlert('TRAP');
    showToast(result.spoken ? 'SOS alert fired: haptics + offline voice' : 'SOS alert fired (device audio unavailable)', 'danger');
  }, [fireAlert, showToast]);

  // Automatic alert on transition into TRAP, with cooldown protection.
  useEffect(() => {
    const previous = previousAlertLevelRef.current;
    previousAlertLevelRef.current = alertLevel;

    if (alertLevel !== 'TRAP' || previous === 'TRAP') return;
    const now = Date.now();
    if (now - lastTrapAlertAtRef.current < TRAP_ALERT_COOLDOWN_MS) return;
    lastTrapAlertAtRef.current = now;

    const result = fireAlert('TRAP');
    showToast(
      result.spoken
        ? 'CANYON TRAP: automatic voice + haptic alert issued'
        : 'CANYON TRAP: haptic alert issued (voice unavailable)',
      'danger',
    );
  }, [alertLevel, fireAlert, showToast]);

  const moveRangerBy = useCallback((deltaX, deltaY) => {
    setRangerPos((prev) => clampPos({ x: prev.x + deltaX, y: prev.y + deltaY }, GRID_SIZE));
  }, []);

  const placeRanger = useCallback((pos) => {
    setRangerPos(clampPos(pos, GRID_SIZE));
    setInteractionMode('move');
  }, []);

  const setIgnition = useCallback((pos) => {
    setFireOrigin(clampPos(pos, GRID_SIZE));
  }, []);

  const handleParseSms = useCallback(() => {
    const parsed = parseFsiSms(smsText);
    setLastSmsResult(parsed);
    setPendingSmsOrigin({ x: parsed.x, y: parsed.y });
    showToast(
      parsed.isValid
        ? `FSI fix mapped to (${parsed.x}, ${parsed.y}) — ready to load`
        : `FSI coordinates invalid/outside sector — fallback (${parsed.x}, ${parsed.y})`,
      parsed.isValid ? 'info' : 'warn',
    );
  }, [smsText, showToast]);

  const loadSmsIntoMap = useCallback(() => {
    const target = pendingSmsOrigin || (lastSmsResult ? { x: lastSmsResult.x, y: lastSmsResult.y } : null);
    if (!target) {
      handleParseSms();
      showToast('Parse the SMS first, then load it into the map.', 'warn');
      return;
    }
    setFireOrigin(clampPos(target, GRID_SIZE));
    setActiveTab('tactical');
    showToast(`Ignition loaded at (${target.x}, ${target.y}) — tactical map updated`, 'info');
  }, [pendingSmsOrigin, lastSmsResult, handleParseSms, showToast]);

  const selectPreset = useCallback((preset) => {
    setSmsText(preset.text);
    setLastSmsResult(null);
    setPendingSmsOrigin(null);
    showToast(`Loaded preset: ${preset.name}`, 'info');
  }, [showToast]);

  const resetDemo = useCallback(() => {
    setSmsText(DEFAULT_SMS);
    setLastSmsResult(null);
    setPendingSmsOrigin(null);
    setMinutes(45);
    setWindSpeed(25);
    setWindDeg(0);
    setFireOrigin(DEFAULT_FIRE_ORIGIN);
    setRangerPos(DEFAULT_RANGER_POS);
    setInteractionMode('move');
    setSimDockCollapsed(false);
    setActiveTab('tactical');
    showToast('Demo state reset', 'info');
  }, [showToast]);

  // Global arrow-key movement; ignore fields and let the canvas own its own keyboard handling.
  useEffect(() => {
    function onKeyDown(e) {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName)) return;
      if (e.target?.tagName === 'CANVAS') return;
      let dx = 0;
      let dy = 0;
      if (e.key === 'ArrowUp') dy = -1;
      else if (e.key === 'ArrowDown') dy = 1;
      else if (e.key === 'ArrowLeft') dx = -1;
      else if (e.key === 'ArrowRight') dx = 1;
      else return;
      e.preventDefault();
      moveRangerBy(dx, dy);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [moveRangerBy]);

  const parsedCell = lastSmsResult ? cellAt(baseGrid, lastSmsResult.x, lastSmsResult.y) : null;

  return (
    <div className="app-shell">
      <CommandBar isOnline={isOnline} onSos={handleSos} />
      <NavTabs activeTab={activeTab} onChange={setActiveTab} />

      <main className="main-container">
        {activeTab === 'tactical' && (
          <section className="view-enter" aria-label="Tactical map view">
            <div className="tactical-layout">
              <div className="panel panel-pad tactical-stage">
                <div className="section-header">
                  <div>
                    <h2 className="section-title">Live Tactical Overlay</h2>
                    <div className="section-kicker">40×40 terrain sector • 100m resolution • deterministic spread model</div>
                  </div>
                  <div className={`status-pill ${alertLevel === 'TRAP' ? 'connectivity-pill--offline' : 'connectivity-pill--online'}`}>
                    <span className="status-dot" />
                    {alertLevel === 'TRAP' ? 'CANYON TRAP' : alertLevel === 'WARNING' ? 'EMBER WARNING' : 'SAFE CORRIDOR'}
                  </div>
                </div>

                <div className="map-frame">
                  <TacticalMap
                    grid={grid}
                    safeRoute={safeRoute}
                    rangerPos={rangerPos}
                    fireOrigin={fireOrigin}
                    interactionMode={interactionMode}
                    onMoveRanger={placeRanger}
                    onSetFireOrigin={setIgnition}
                  />
                </div>

                <div className="floating-legend" aria-label="Map legend">
                  <div className="floating-legend__title">Map Legend</div>
                  <div className="legend-grid">
                    <LegendItem color="#105c3a" label="Shola Forest" />
                    <LegendItem color="#5c6234" label="Eucalyptus" />
                    <LegendItem color="#22d3ee" label="Water Stream" />
                    <LegendItem color="#dc2626" label="Active Fire" />
                    <LegendItem color="#fbbf24" label="Ember Risk" />
                    <LegendItem color="#facc15" label="Canyon Trap" />
                    <LegendItem color="#22c55e" label="Safe Exit" />
                  </div>
                </div>

                <div className="info-strip">
                  <InfoCard
                    label="Ranger Cell"
                    value={rangerCell ? `${rangerCell.fuel} • ${rangerCell.elevation}m` : '--'}
                    detail={rangerCell ? `Slope ${rangerCell.slopeDeg}° • Fire ${rangerCell.fireRisk.toFixed(2)} • Ember ${rangerCell.emberRisk.toFixed(2)}` : ''}
                    tone={alertLevel === 'TRAP' ? 'danger' : alertLevel === 'WARNING' ? 'warn' : 'ok'}
                  />
                  <InfoCard
                    label="Route Guidance"
                    value={`${Math.round(nextBearing)}° ${bearingLabel(nextBearing)} • ${distanceMeters}m`}
                    detail={`${alertLevel} • target: ${targetType === 'water' ? 'Water Stream' : targetType === 'safe_exit' ? 'Road Exit' : 'None'}`}
                    tone={alertLevel === 'TRAP' ? 'danger' : alertLevel === 'WARNING' ? 'warn' : 'ok'}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gap: 16, minWidth: 0 }}>
                <section className="panel sim-dock panel-pad" aria-label="Simulation controls">
                  <button
                    type="button"
                    className="sim-dock__toggle"
                    onClick={() => setSimDockCollapsed((v) => !v)}
                    aria-expanded={!simDockCollapsed}
                  >
                    <span className="sim-dock__title">Simulation Console</span>
                    <span style={{ color: 'var(--muted)', fontSize: '0.72rem' }}>{simDockCollapsed ? 'Expand ▲' : 'Collapse ▼'}</span>
                  </button>

                  {!simDockCollapsed && (
                    <div className="sim-dock__body">
                      <SliderRow label="Elapsed Time" displayValue={`${minutes} min`} min={0} max={120} step={1} value={minutes} onChange={setMinutes} />
                      <SliderRow label="Wind Speed" displayValue={`${windSpeed} km/h`} min={0} max={60} step={1} value={windSpeed} onChange={setWindSpeed} />
                      <SliderRow label="Wind Direction" displayValue={`${windDeg}° ${bearingLabel(windDeg)}`} min={0} max={360} step={5} value={windDeg} onChange={setWindDeg} />

                      <div style={{ gridColumn: '1 / -1' }}>
                        <div style={{ color: 'var(--muted)', fontSize: '0.7rem', marginBottom: 6 }}>Canvas Interaction Mode</div>
                        <div className="mode-toggle">
                          <button
                            type="button"
                            className={`mode-toggle__btn ${interactionMode === 'move' ? 'mode-toggle__btn--active' : ''}`}
                            onClick={() => setInteractionMode('move')}
                          >
                            Move Ranger
                          </button>
                          <button
                            type="button"
                            className={`mode-toggle__btn ${interactionMode === 'fire' ? 'mode-toggle__btn--active mode-toggle__btn--active-fire' : ''}`}
                            onClick={() => setInteractionMode('fire')}
                          >
                            Set Ignition
                          </button>
                        </div>
                      </div>

                      <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button type="button" className="btn btn--ghost" onClick={resetDemo}>Reset Demo</button>
                        <button type="button" className="btn btn--danger-soft" onClick={handleSos}>Test Audio & Haptic Alert</button>
                      </div>
                    </div>
                  )}
                </section>

                <section className="panel panel-pad">
                  <div className="section-header">
                    <div>
                      <h2 className="section-title">Field Coordinates</h2>
                      <div className="section-kicker">Live engine state used by map and HUD</div>
                    </div>
                  </div>
                  <div className="diag-list">
                    <DiagRow label="Ignition cell" value={`(${fireOrigin.x}, ${fireOrigin.y}) • ${fireOriginCell?.elevation ?? '--'}m`} />
                    <DiagRow label="Ranger cell" value={`(${rangerPos.x}, ${rangerPos.y})`} />
                    <DiagRow label="Alert state" value={alertLevel} />
                    <DiagRow label="Last alert" value={lastAlert ? `${lastAlert.alertLevel}${lastAlert.vibrated ? ' • haptic' : ''}${lastAlert.spoken ? ' • voice' : ''}` : 'None'} />
                  </div>
                </section>
              </div>
            </div>
          </section>
        )}

        {activeTab === 'fog' && (
          <section className="view-enter hud-shell" aria-label="Fog HUD view">
            <GlanceHud
              nextBearing={nextBearing}
              distanceMeters={distanceMeters}
              alertLevel={alertLevel}
              targetType={targetType}
              onExitHud={() => setActiveTab('tactical')}
              onTestAlert={handleSos}
            />
            <div className="hud-dpad">
              <Dpad onMove={moveRangerBy} compact />
            </div>
            <div style={{ textAlign: 'center', color: 'var(--muted)', fontSize: '0.72rem', marginTop: 8 }}>
              D-Pad moves the ranger live • route and bearing recalculate immediately
            </div>
          </section>
        )}

        {activeTab === 'sms' && (
          <section className="view-enter" aria-label="SMS dispatch view">
            <div className="panel panel-pad">
              <div className="section-header">
                <div>
                  <h2 className="section-title">FSI SMS Dispatch</h2>
                  <div className="section-kicker">Paste a raw Forest Survey of India alert or select a Nilgiris preset</div>
                </div>
                <span className="sector-pill connectivity-pill--online">OFFLINE PARSER</span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.35fr) minmax(260px, 0.85fr)', gap: 14, alignItems: 'start' }}>
                <div>
                  <div className="terminal-card">
                    <div className="terminal-card__bar">
                      <span className="terminal-dot" style={{ background: '#ef4444' }} />
                      <span className="terminal-dot" style={{ background: '#f59e0b' }} />
                      <span className="terminal-dot" style={{ background: '#10b981' }} />
                      <span className="terminal-card__title">fsi://sms-inbox/raw</span>
                    </div>
                    <textarea
                      className="terminal-textarea"
                      value={smsText}
                      onChange={(e) => setSmsText(e.target.value)}
                      placeholder="FSI Fire Alert: Lat 11.4102, Lon 76.6950, Nilgiris North"
                      spellCheck={false}
                      aria-label="Raw FSI SMS text"
                    />
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
                    <button type="button" className="btn btn--primary" onClick={handleParseSms}>Parse Alert</button>
                    <button type="button" className="btn btn--cyan" onClick={loadSmsIntoMap}>Load Into Tactical Map</button>
                  </div>
                </div>

                <div>
                  <div style={{ color: 'var(--muted)', fontSize: '0.7rem', fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 7 }}>
                    Realistic Presets
                  </div>
                  <div className="preset-list">
                    {SMS_PRESETS.map((preset) => (
                      <button key={preset.id} type="button" className="preset-btn" onClick={() => selectPreset(preset)}>
                        <div className="preset-btn__name">{preset.name}</div>
                        <div className="preset-btn__meta">{preset.meta}</div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--panel-border)' }}>
                <div style={{ color: 'var(--muted)', fontSize: '0.7rem', fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 8 }}>
                  Parsed Fix
                </div>
                {lastSmsResult ? (
                  <div className="parse-grid">
                    <InfoCard label="Raw Lat / Lon" value={`${lastSmsResult.rawLat ?? '--'} / ${lastSmsResult.rawLon ?? '--'}`} detail={lastSmsResult.isValid ? 'Inside Doddabetta-04 bounding box' : 'Outside sector — safe fallback applied'} tone={lastSmsResult.isValid ? 'ok' : 'warn'} />
                    <InfoCard label="Grid X / Y" value={`${lastSmsResult.x} / ${lastSmsResult.y}`} detail="100m cell indices" tone="ok" />
                    <InfoCard label="Elevation" value={parsedCell ? `${parsedCell.elevation}m` : '--'} detail="Terrain elevation at parsed cell" tone="ok" />
                    <InfoCard label="Local Slope" value={parsedCell ? `${parsedCell.slopeDeg}°` : '--'} detail="Pre-computed neighboring steepness" tone={parsedCell && parsedCell.slopeDeg > 18 ? 'warn' : 'ok'} />
                  </div>
                ) : (
                  <div style={{ color: 'var(--muted)', fontSize: '0.8rem' }}>No SMS parsed yet. Parse an alert to inspect terrain metadata.</div>
                )}
              </div>
            </div>
          </section>
        )}

        {activeTab === 'telemetry' && (
          <section className="view-enter" aria-label="Telemetry and diagnostics view">
            <div className="panel panel-pad">
              <div className="section-header">
                <div>
                  <h2 className="section-title">Telemetry & Diagnostics</h2>
                  <div className="section-kicker">Live metrics derived from the active simulation and escape router</div>
                </div>
                <span className={`status-pill ${isOnline ? 'connectivity-pill--online' : 'connectivity-pill--offline'}`}>
                  <span className="status-dot" />
                  {isOnline ? 'SYNC READY' : 'OFFLINE EDGE'}
                </span>
              </div>

              <div className="kpi-grid">
                <KpiCard label="Active Burning Area" value={telemetry.burningHectares} unit="ha" detail="Cells with fireRisk > 0.6 (1 cell = 1 ha)" tone={kpiTone(telemetry.burningHectares)} />
                <KpiCard label="Ember Spot Zones" value={telemetry.emberZones} unit="cells" detail="Downwind spotting risk > 0.3" tone={kpiTone(telemetry.emberZones)} />
                <KpiCard label="Canyon Traps Flagged" value={telemetry.trapCells} unit="cells" detail="Unburned chimney entrapment cells" tone={kpiTone(telemetry.trapCells)} />
                <KpiCard label="Escape Route Distance" value={telemetry.routeDistanceMeters} unit="m" detail={`A* path from ranger to ${telemetry.targetType === 'water' ? 'water refuge' : 'road exit'}`} tone="ok" />
                <KpiCard label="Target Safe Zone" value={telemetry.targetType === 'water' ? 'Water Stream' : telemetry.targetType === 'safe_exit' ? 'Road Exit' : 'None'} detail="Nearest reachable safe target" tone={telemetry.targetType === 'none' ? 'warn' : 'ok'} />
                <KpiCard label="Offline Cache Verification" value={isOnline ? 'READY' : 'VERIFIED'} unit="" detail="Service worker + precached app shell" tone="ok" />
              </div>

              <div className="diag-list">
                <DiagRow label="Service worker" value="autoUpdate • Workbox precache" />
                <DiagRow label="Cached assets" value="JS • CSS • HTML • SVG • JSON • webmanifest" />
                <DiagRow label="Physics engine" value={`simulateFire • t=${minutes}m • ${windSpeed}km/h @ ${windDeg}°`} />
                <DiagRow label="Router" value={`8-dir A* • ${safeRoute.length} waypoints • alert ${alertLevel}`} />
                <DiagRow label="Ignition / Ranger" value={`(${fireOrigin.x},${fireOrigin.y}) → (${rangerPos.x},${rangerPos.y})`} />
              </div>
            </div>
          </section>
        )}
      </main>

      {toast && (
        <div className={`toast ${toast.tone === 'danger' ? 'toast--danger' : ''}`} role="status">
          {toast.message}
        </div>
      )}
    </div>
  );
}

function LegendItem({ color, label }) {
  return (
    <div className="legend-item">
      <span className="legend-swatch" style={{ background: color, color }} />
      <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
    </div>
  );
}

function InfoCard({ label, value, detail, tone = 'ok' }) {
  return (
    <div className={`info-card info-card--${tone}`}>
      <div className="info-card__label">{label}</div>
      <div className="info-card__value">{value}</div>
      <div className="info-card__detail">{detail}</div>
    </div>
  );
}

function SliderRow({ label, displayValue, value, min, max, step, onChange }) {
  return (
    <label className="slider-row">
      <span className="slider-row__head">
        <span>{label}</span>
        <span className="slider-row__value">{displayValue}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
      />
    </label>
  );
}

function DiagRow({ label, value }) {
  return (
    <div className="diag-row">
      <span className="diag-row__label">{label}</span>
      <span className="diag-row__value">{value}</span>
    </div>
  );
}

function KpiCard({ label, value, unit, detail, tone = 'ok' }) {
  const color = tone === 'danger' ? '#fca5a5' : tone === 'warn' ? '#fcd34d' : '#86efac';
  return (
    <div className="kpi-card">
      <div className="kpi-card__label">{label}</div>
      <div className="kpi-card__value" style={{ color }}>
        {value}
        {unit ? <span className="kpi-card__unit">{unit}</span> : null}
      </div>
      <div className="kpi-card__detail">{detail}</div>
    </div>
  );
}

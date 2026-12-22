import React, { useEffect, useMemo, useRef, useState } from 'react';
import { triggerRangerAlert } from '../utils/alerts.js';

/**
 * Field Squad HUD: high-contrast, glanceable LCES escape routing for ground crews.
 * Fully offline — vibration + offline voice are handled by utils/alerts.js.
 */

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function normalizeBearing(bearing) {
  const n = Number(bearing);
  if (!Number.isFinite(n)) return 0;
  return ((Math.round(n) % 360) + 360) % 360;
}

function bearingToCardinal(bearing) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(normalizeBearing(bearing) / 45) % 8];
}

function paletteForLevel(level) {
  if (level === 'TRAP') {
    return {
      bg: '#b91c1c',
      bg2: '#7f1d1d',
      text: '#fff7f7',
      accent: '#fecaca',
      panel: 'rgba(0,0,0,0.22)',
      label: 'CANYON TRAP',
      sub: 'RAVINE / FIRE ENCROACHMENT',
    };
  }
  if (level === 'WARNING') {
    return {
      bg: '#b45309',
      bg2: '#78350f',
      text: '#fffbeb',
      accent: '#fde68a',
      panel: 'rgba(0,0,0,0.20)',
      label: 'EMBER WARNING',
      sub: 'MOVE WITH CAUTION',
    };
  }
  if (level !== 'SAFE') {
    return {
      bg: '#334155',
      bg2: '#1e293b',
      text: '#f8fafc',
      accent: '#cbd5e1',
      panel: 'rgba(0,0,0,0.22)',
      label: 'ROUTE UNVERIFIED',
      sub: 'CONFIRM ESCAPE ROUTE',
    };
  }
  return {
    bg: '#065f46',
    bg2: '#064e3b',
    text: '#ecfdf5',
    accent: '#bbf7d0',
    panel: 'rgba(0,0,0,0.18)',
    label: 'SAFE CORRIDOR',
    sub: 'FOLLOW ESCAPE BEARING',
  };
}

function formatDistance(distanceMeters) {
  const d = Math.max(0, Math.round(Number(distanceMeters) || 0));
  if (d >= 1000) {
    const km = d / 1000;
    return `${km % 1 === 0 ? km.toFixed(0) : km.toFixed(1)} km`;
  }
  return `${d} m`;
}

export default function GlanceHud({
  nextBearing = 0,
  distanceMeters = 0,
  alertLevel = 'UNKNOWN',
  targetType = 'safe_exit',
  squad = null,
  squads = [],
  squadRisk = null,
  fogMode = false,
  selectedSquadId = '',
  onSelectSquad,
  waterDistanceMeters = 0,
  tankerDistanceMeters = 0,
  tankerName = '—',
  containmentPercent = 0,
  lcesBreach = false,
  isOffline = true,
  onExitHud,
  onTestAlert,
  onBreachAlert,
}) {
  const [pulseOn, setPulseOn] = useState(true);
  const lastBreachAtRef = useRef(0);
  const BREACH_COOLDOWN_MS = 8000;

  const bearing = normalizeBearing(nextBearing);
  const cardinal = bearingToCardinal(bearing);
  const distanceText = formatDistance(distanceMeters);
  const palette = paletteForLevel(alertLevel);

  const targetLabel =
    targetType === 'water'
      ? 'WATER STREAM (UNVERIFIED REFUGE)'
      : targetType === 'safe_exit'
        ? 'ROAD EXIT'
        : 'NO VERIFIED TARGET';
  const mainLine = `${bearing}° ${cardinal} • ${distanceText} TO ${targetLabel}`;

  useEffect(() => {
    if (alertLevel !== 'TRAP' && !lcesBreach) {
      setPulseOn(true);
      return undefined;
    }
    const id = window.setInterval(() => setPulseOn((v) => !v), 450);
    return () => window.clearInterval(id);
  }, [alertLevel, lcesBreach]);

  // Multi-sensory LCES breach alert: vibration + offline voice, cooldown protected.
  useEffect(() => {
    if (!lcesBreach) return;
    const now = Date.now();
    if (now - lastBreachAtRef.current < BREACH_COOLDOWN_MS) return;
    lastBreachAtRef.current = now;

    if (typeof onBreachAlert === 'function') {
      onBreachAlert();
    } else {
      triggerRangerAlert('TRAP', bearing, distanceMeters);
    }
  }, [lcesBreach, onBreachAlert, bearing, distanceMeters]);

  const background = useMemo(() => {
    if ((alertLevel === 'TRAP' || lcesBreach) && !pulseOn) return palette.bg2;
    return `linear-gradient(180deg, ${palette.bg} 0%, ${palette.bg2} 100%)`;
  }, [alertLevel, lcesBreach, pulseOn, palette]);

  const statusLabel = lcesBreach ? 'LCES BUFFER BREACH' : palette.label;

  return (
    <div
      role="region"
      aria-label="Field squad escape HUD"
      className="hud-shell-inner"
      style={{
        minHeight: 'calc(100vh - 220px)',
        borderRadius: 16,
        padding: 16,
        background,
        color: palette.text,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        boxShadow: 'inset 0 0 0 2px rgba(255,255,255,0.16), 0 12px 40px rgba(0,0,0,0.35)',
        transition: 'background 120ms linear',
      }}
    >
      <div className="hud-header">
        <div>
          <div className="hud-eyebrow" style={{ color: palette.accent }}>
            Field Squad HUD
          </div>
          <div className="hud-subline">Zero-visibility LCES escape • read in 1 second</div>
        </div>

        <div className="hud-header-actions">
          <label className="hud-select-wrap">
            <span className="sr-only">Select squad</span>
            <select
              className="hud-select"
              value={selectedSquadId || squad?.squadId || ''}
              onChange={(e) => onSelectSquad?.(e.target.value)}
              aria-label="Select squad"
            >
              {(squads.length ? squads : squad ? [squad] : []).map((item) => (
                <option key={item.squadId} value={item.squadId}>
                  {item.squadId}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="hud-ghost-btn" onClick={onExitHud}>
            Exit to Command
          </button>
        </div>
      </div>

      <div className="hud-compass-zone">
        <div
          className="hud-compass"
          style={{
            background: palette.panel,
            borderColor: 'rgba(255,255,255,0.28)',
          }}
        >
          <div className="hud-compass-inner" />
          <div
            aria-hidden="true"
            style={{
              transform: `rotate(${bearing}deg)`,
              transition: 'transform 160ms linear',
              width: '100%',
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 'min(28vw, 150px)',
              lineHeight: 1,
              textShadow: '0 4px 18px rgba(0,0,0,0.35)',
              filter: 'drop-shadow(0 0 8px rgba(255,255,255,0.16))',
            }}
          >
            <span style={{ transform: 'translateY(-6px)' }}>↑</span>
          </div>
          <div className="hud-cardinal" style={{ color: palette.accent }}>{cardinal}</div>
        </div>

        <div className="hud-mainline">{mainLine}</div>

        <div
          className={`hud-banner ${lcesBreach ? 'hud-banner--breach' : ''}`}
          style={{
            color: palette.accent,
            background: 'rgba(0,0,0,0.22)',
            borderColor: 'rgba(255,255,255,0.24)',
          }}
        >
          {statusLabel}
        </div>
        <div className="hud-banner-sub">{lcesBreach ? 'MOVE NOW • VIBRATION + VOICE ACTIVE' : palette.sub}</div>

        {fogMode && (
          <div className="hud-fog-warning" role="status">
            <strong>HOUR 12 TWIST: DENSE FOG / COMMS BLACKOUT.</strong>
            Visual range under 20m. No command uplink. Use compass bearing and preloaded A* packet.
          </div>
        )}

        {squadRisk && (
          <div className={`hud-forecast hud-forecast--${squadRisk.level.toLowerCase()}`}>
            <span>15-MIN SAFETY AGENT</span>
            <strong>{Math.round((squadRisk.risk || 0) * 100)}% entrapment risk</strong>
            <div>{squadRisk.reason}</div>
            <em>{squadRisk.advice}</em>
          </div>
        )}
      </div>

      <div className="hud-task-grid">
        <HudMetric label="Assigned Sector" value={squad?.sector || 'UNASSIGNED'} />
        <HudMetric label="Task" value={squad?.task || 'STANDBY'} />
        <HudMetric label="Containment" value={`${Math.round(containmentPercent)}%`} />
        <HudMetric label="Water Refill" value={formatDistance(waterDistanceMeters)} />
        <HudMetric label="Tanker Link" value={formatDistance(tankerDistanceMeters)} />
        <HudMetric label="Tanker Node" value={tankerName} small />
        <HudMetric label="15-Min Forecast" value={`${Math.round((squadRisk?.risk || 0) * 100)}%`} />
        <HudMetric label="Comms" value={fogMode ? 'BLACKOUT' : 'LOCAL MESH'} small />
      </div>

      {lcesBreach && (
        <div className="hud-breach-callout" role="alert">
          <strong>LCES SAFETY BUFFER BREACHED.</strong> Fire, embers, or a ravine trap is inside
          the crew buffer. Haptic and offline voice alerts have been issued. Move along the compass
          bearing immediately.
        </div>
      )}

      <div className="hud-footer">
        <button type="button" className="hud-ghost-btn hud-ghost-btn--wide" onClick={onTestAlert}>
          Test Audio & Haptic Alert
        </button>
        <div className="hud-mode-pill">
          {fogMode
            ? 'COMMS BLACKOUT • PRELOADED PACKET ONLY'
            : isOffline
              ? 'AIRPLANE MODE • FULLY OFFLINE'
              : 'ONLINE • OFFLINE CACHE READY'}
        </div>
      </div>
    </div>
  );
}

function HudMetric({ label, value, small = false }) {
  return (
    <div className="hud-metric">
      <div className="hud-metric__label">{label}</div>
      <div className={`hud-metric__value ${small ? 'hud-metric__value--small' : ''}`}>{value}</div>
    </div>
  );
}

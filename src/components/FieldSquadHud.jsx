import React, { useEffect, useRef } from 'react';
import { Radio, ShieldAlert, WifiOff } from 'lucide-react';

import Dpad from './Dpad.jsx';
import { triggerRangerAlert } from '../utils/alerts.js';

function normalizeBearing(bearing) {
  const n = Number(bearing);
  if (!Number.isFinite(n)) return 0;
  return ((Math.round(n) % 360) + 360) % 360;
}

function bearingToCardinal(bearing) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(normalizeBearing(bearing) / 45) % 8];
}

function formatDistance(meters) {
  const d = Math.max(0, Math.round(Number(meters) || 0));
  if (d >= 1000) {
    const km = d / 1000;
    return `${km % 1 === 0 ? km.toFixed(0) : km.toFixed(1)} km`;
  }
  return `${d} m`;
}

function paletteFor(danger, warning, unverified = false) {
  if (danger) {
    return {
      bg: '#b91c1c',
      bg2: '#450a0a',
      text: '#fff7f7',
      accent: '#fecaca',
      border: 'rgba(254,202,202,0.65)',
      label: 'LCES CANYON TRAP — EVACUATE NOW',
      sub: 'RED ALERT • VIBRATION + VOICE ARMED',
    };
  }
  if (unverified) {
    return {
      bg: '#334155',
      bg2: '#0f172a',
      text: '#f8fafc',
      accent: '#cbd5e1',
      border: 'rgba(203,213,225,0.55)',
      label: 'ROUTE UNVERIFIED — CONFIRM ESCAPE ROUTE',
      sub: 'NO VERIFIED SAFE ROUTE • DO NOT ASSUME CORRIDOR IS CLEAR',
    };
  }
  if (warning) {
    return {
      bg: '#b45309',
      bg2: '#78350f',
      text: '#fffbeb',
      accent: '#fde68a',
      border: 'rgba(253,230,138,0.55)',
      label: 'LCES WARNING — EMBER / FIRE NEARBY',
      sub: 'MOVE WITH CAUTION ALONG ESCAPE BEARING',
    };
  }
  return {
    bg: '#065f46',
    bg2: '#022c22',
    text: '#ecfdf5',
    accent: '#a7f3d0',
    border: 'rgba(167,243,208,0.45)',
    label: 'SAFE CORRIDOR — HOLD BEARING TO EXIT',
    sub: 'LCES BUFFER CLEAR • FOLLOW PRELOADED A* ROUTE',
  };
}

export default function FieldSquadHud({
  squads = [],
  selectedSquadId = '',
  onSelectSquad,
  squad = null,
  risk = null,
  nextBearing = 0,
  distanceMeters = 0,
  targetType = 'safe_exit',
  waterDistanceMeters = 0,
  tankerDistanceMeters = 0,
  tankerName = '—',
  containmentPercent = 0,
  isOffline = true,
  fogMode = false,
  lcesBreach = false,
  escapeRoute = [],
  onMove,
  onExitHud,
  onTestAlert,
  onAlertIssued,
}) {
  const bearing = normalizeBearing(nextBearing);
  const cardinal = bearingToCardinal(bearing);
  const level = risk?.level || squad?.escapeAlertLevel || 'UNKNOWN';
  const unverified = level === 'UNKNOWN';
  const danger = level === 'TRAP' || lcesBreach;
  const warning = level === 'WARNING' || unverified;
  const palette = paletteFor(danger, warning, unverified && !danger);
  const lastAlertAtRef = useRef(0);
  const ALERT_COOLDOWN_MS = 8000;

  const targetLabel =
    targetType === 'water'
      ? 'WATER STREAM REFUGE (UNVERIFIED)'
      : targetType === 'safe_exit'
        ? 'ROAD EXIT'
        : 'NO VERIFIED TARGET';

  // Active LCES canyon trap / buffer breach: red screen + vibration + offline voice.
  useEffect(() => {
    if (!danger) return;
    const now = Date.now();
    if (now - lastAlertAtRef.current < ALERT_COOLDOWN_MS) return;
    lastAlertAtRef.current = now;
    const result = triggerRangerAlert('TRAP', bearing, distanceMeters);
    onAlertIssued?.(result);
  }, [danger, bearing, distanceMeters, onAlertIssued]);

  const handleTestAlert = () => {
    lastAlertAtRef.current = Date.now();
    const result = triggerRangerAlert(danger ? 'TRAP' : warning ? 'WARNING' : 'TRAP', bearing, distanceMeters);
    onAlertIssued?.(result);
    onTestAlert?.(result);
  };

  return (
    <section
      className={`view-enter field-hud ${danger ? 'field-hud--danger' : warning ? 'field-hud--warning' : 'field-hud--safe'}`}
      aria-label="Field Squad Edge HUD"
      data-alert={
        danger ? 'TRAP' : unverified ? 'UNKNOWN' : warning ? 'WARNING' : 'SAFE'
      }
      style={{
        background: `linear-gradient(180deg, ${palette.bg} 0%, ${palette.bg2} 100%)`,
        color: palette.text,
        borderColor: palette.border,
      }}
    >
      <header className="field-hud__header">
        <div>
          <div className="field-hud__eyebrow" style={{ color: palette.accent }}>
            <Radio size={14} aria-hidden="true" /> Field Squad Edge HUD
          </div>
          <div className="field-hud__sub">
            Zero-visibility Airplane Mode • glanceable escape guidance
          </div>
        </div>
        <div className="field-hud__header-actions">
          <span className={`field-hud__net ${isOffline || fogMode ? 'field-hud__net--offline' : ''}`}>
            {isOffline || fogMode ? <WifiOff size={13} aria-hidden="true" /> : <Radio size={13} aria-hidden="true" />}
            {isOffline || fogMode ? 'AIRPLANE MODE' : 'MESH LINK'}
          </span>
          <button type="button" className="hud-ghost-btn" onClick={onExitHud}>
            Exit to Command Twin
          </button>
        </div>
      </header>

      <div className="field-hud__squads" role="group" aria-label="Select squad">
        {(squads.length ? squads : squad ? [squad] : []).map((item) => {
          const active = item.squadId === (squad?.squadId || selectedSquadId);
          return (
            <button
              key={item.squadId}
              type="button"
              className={`field-hud__squad-btn ${active ? 'field-hud__squad-btn--active' : ''}`}
              onClick={() => onSelectSquad?.(item.squadId)}
              aria-pressed={active}
            >
              <strong>{item.squadId.replace('Squad ', '')}</strong>
              <small>{item.sector}</small>
            </button>
          );
        })}
      </div>

      <div className="field-hud__banner" role="alert" aria-live="assertive">
        <ShieldAlert size={20} aria-hidden="true" />
        <div>
          <strong>{palette.label}</strong>
          <small>{lcesBreach ? 'ACTIVE LCES BUFFER BREACH • MOVE NOW' : palette.sub}</small>
        </div>
      </div>

      <div className="field-hud__compass-zone">
        <div className="field-hud__compass" style={{ borderColor: palette.border }}>
          <div
            className="field-hud__arrow"
            style={{ transform: `rotate(${bearing}deg)` }}
            aria-hidden="true"
          >
            ↑
          </div>
          <div className="field-hud__cardinal" style={{ color: palette.accent }}>
            {cardinal} • {bearing}°
          </div>
        </div>

        <div className="field-hud__readout">
          <div className="field-hud__distance">{formatDistance(distanceMeters)}</div>
          <div className="field-hud__target">TO {targetLabel}</div>
          <div className="field-hud__route-line">
            {escapeRoute?.length ? `${escapeRoute.length} A* waypoints preloaded` : 'A* route pending'}
          </div>
          <div className="field-hud__coords">
            Squad cell ({squad?.position?.x ?? '--'}, {squad?.position?.y ?? '--'}) • Sector{' '}
            {squad?.sector || '—'}
          </div>
        </div>
      </div>

      {fogMode && (
        <div className="field-hud__fog" role="status">
          <strong>FOG / COMMS BLACKOUT ACTIVE.</strong> Visual range under 20m, command uplink
          offline. Follow compass bearing and cached squad packet.
        </div>
      )}

      {risk && (
        <div
          className={`field-hud__risk field-hud__risk--${String(risk.level || 'unknown').toLowerCase()}`}
        >
          <div>
            <span>15-MIN SAFETY AGENT</span>
            <strong>{Math.round((risk.risk || 0) * 100)}% entrapment risk</strong>
          </div>
          <p>{risk.reason}</p>
          <em>{risk.advice}</em>
        </div>
      )}

      <div className="field-hud__metrics">
        <div><span>Task</span><strong>{squad?.task || 'STANDBY'}</strong></div>
        <div><span>Containment</span><strong>{Math.round(containmentPercent || 0)}%</strong></div>
        <div><span>Water Refill</span><strong>{formatDistance(waterDistanceMeters)}</strong></div>
        <div><span>Nearest Tanker</span><strong>{formatDistance(tankerDistanceMeters)}</strong></div>
        <div><span>Tanker Node</span><strong>{tankerName}</strong></div>
        <div><span>Offline Packet</span><strong>CACHED</strong></div>
      </div>

      {danger && (
        <div className="field-hud__danger-callout" role="alert">
          <strong>CANYON TRAP / LCES BREACH — SCREEN RED.</strong> Vibration pattern and offline voice
          warning issued. Move immediately along bearing {bearing}° ({cardinal}) for{' '}
          {formatDistance(distanceMeters)} to {targetLabel.toLowerCase()}.
        </div>
      )}

      <div className="field-hud__controls">
        <div className="field-hud__dpad">
          <div className="field-hud__control-label">Touch D-Pad • Move {squad?.squadId || 'Squad'}</div>
          <Dpad onMove={onMove} compact />
        </div>
        <div className="field-hud__actions">
          <button type="button" className="field-hud__test-btn" onClick={handleTestAlert}>
            Test Voice + Vibration Alert
          </button>
          <div className="field-hud__legend">
            <span><i style={{ background: '#4ade80' }} /> Green A* escape corridor</span>
            <span><i style={{ background: '#f8fafc' }} /> Containment fireline</span>
            <span><i style={{ background: '#22d3ee' }} /> Water / tanker road node</span>
          </div>
        </div>
      </div>
    </section>
  );
}

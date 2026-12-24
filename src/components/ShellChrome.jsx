import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BrainCircuit,
  ChevronDown,
  ChevronUp,
  Cloud,
  Compass,
  Map as MapIcon,
  Phone,
  RotateCcw,
  Settings,
  UserRound,
  Users,
  Wifi,
  Wind,
} from 'lucide-react';

import { DataModeSwitcher } from './CommandBar.jsx';

const IST_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const IST_HM = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function bearingLabel(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const normalized = (((Number(deg) || 0) % 360) + 360) % 360;
  return dirs[Math.round(normalized / 45) % 8];
}

function readNetworkType() {
  if (typeof navigator === 'undefined') return '4G LTE';
  if (navigator.onLine === false) return 'OFFLINE';
  const connection =
    navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const type = connection?.effectiveType || '';
  if (type === '4g') return '4G LTE';
  if (type === '3g') return '3G';
  if (type === '2g' || type === 'slow-2g') return '2G';
  return '4G LTE';
}

/**
 * Live IST clock + battery / network status for the top bar and status strip.
 * Falls back to plan defaults (88% battery, 4G LTE) when the browser does not
 * expose the Battery Status API.
 */
export function useDeviceStatus(isOnline, fogMode) {
  const [timeText, setTimeText] = useState(() => IST_TIME.format(new Date()));
  const [batteryPercent, setBatteryPercent] = useState(88);
  const [networkLabel, setNetworkLabel] = useState(() => readNetworkType());

  useEffect(() => {
    const id = window.setInterval(() => {
      setTimeText(IST_TIME.format(new Date()));
      setNetworkLabel(readNetworkType());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let batteryRef = null;
    const handleLevel = () => {
      if (batteryRef) setBatteryPercent(Math.round(batteryRef.level * 100));
    };
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    if (nav?.getBattery) {
      nav
        .getBattery()
        .then((battery) => {
          if (cancelled) return;
          batteryRef = battery;
          handleLevel();
          battery.addEventListener('levelchange', handleLevel);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
      if (batteryRef) batteryRef.removeEventListener('levelchange', handleLevel);
      batteryRef = null;
    };
  }, []);

  const effectiveOnline = Boolean(isOnline) && !fogMode;
  return {
    timeText,
    batteryPercent,
    networkLabel: effectiveOnline ? networkLabel : 'OFFLINE',
  };
}

const VIEW_OPTIONS = [
  { id: 'twin', label: 'Map', icon: MapIcon },
  { id: 'field', label: 'Field HUD', icon: Users },
  { id: 'metrics', label: 'Metrics', icon: Activity },
];

export function TopBar({
  view,
  onViewChange,
  isOnline,
  fogMode,
  onSos,
  onOpenTools,
  onProfile,
  device,
}) {
  const effectiveOnline = Boolean(isOnline) && !fogMode;
  return (
    <header className="vn-topbar">
      <div className="vn-brand">
        <div className="vn-brand__title">Fire OFF — Mudumalai-04</div>
        <div className={`vn-brand__status ${effectiveOnline ? '' : 'vn-brand__status--offline'}`}>
          <span className="vn-brand__dot" aria-hidden="true" />
          {effectiveOnline ? 'Online' : fogMode ? 'Fog / Comms Blackout' : 'Offline'}
        </div>
      </div>

      <nav className="vn-viewtabs" aria-label="Mission view">
        {VIEW_OPTIONS.map((option) => {
          const Icon = option.icon;
          const active = option.id === view;
          return (
            <button
              key={option.id}
              type="button"
              className={`vn-viewtab ${active ? 'vn-viewtab--active' : ''}`}
              aria-pressed={active}
              onClick={() => onViewChange(option.id)}
            >
              <Icon size={15} strokeWidth={active ? 2.4 : 1.9} aria-hidden="true" />
              <span>{option.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="vn-topbar__right">
        <div className="vn-clock" aria-label="Local time and link status">
          <div className="vn-clock__time">
            {device.timeText}
            <span>IST</span>
          </div>
          <div className="vn-clock__net">
            <Wifi size={13} aria-hidden="true" />
            <span>
              {device.batteryPercent}% · {device.networkLabel}
            </span>
          </div>
        </div>
        <button
          type="button"
          className="vn-sos"
          onClick={onSos}
          title="Fire urgent vibration and offline voice alert"
        >
          <AlertTriangle size={15} aria-hidden="true" />
          <span>SOS</span>
        </button>
        <button
          type="button"
          className="vn-iconbtn"
          onClick={onProfile}
          aria-label="Operator profile"
          title="Range Officer • Sector 4"
        >
          <UserRound size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="vn-iconbtn"
          onClick={onOpenTools}
          aria-label="Tools and settings"
          title="Tools & Settings"
        >
          <Settings size={18} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}

export function IconRail({ activeTab, view, onNavigate, onOpenTools }) {
  const items = [
    {
      id: 'tactical',
      label: 'Tactical Map',
      icon: MapIcon,
      active: view === 'twin' && activeTab === 'tactical',
    },
    {
      id: 'forecast',
      label: 'Fire Occurrence Prediction',
      icon: BrainCircuit,
      active: view === 'twin' && activeTab === 'forecast',
    },
    {
      id: 'incidents',
      label: 'Incidents & Alerts',
      icon: AlertTriangle,
      active: view === 'twin' && activeTab === 'incidents',
    },
    {
      id: 'deploy',
      label: 'Squad Deployment',
      icon: Users,
      active: view === 'twin' && activeTab === 'deploy',
    },
    {
      id: 'telemetry',
      label: 'Telemetry & Diagnostics',
      icon: Activity,
      active: view === 'twin' && activeTab === 'telemetry',
    },
  ];
  return (
    <nav className="vn-rail" aria-label="Operations rail">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            className={`vn-rail__btn ${item.active ? 'vn-rail__btn--active' : ''}`}
            aria-label={item.label}
            aria-pressed={item.active}
            title={item.label}
            onClick={() => onNavigate(item.id)}
          >
            <Icon size={19} strokeWidth={item.active ? 2.2 : 1.8} aria-hidden="true" />
          </button>
        );
      })}
      <div className="vn-rail__spacer" />
      <button
        type="button"
        className="vn-rail__btn"
        aria-label="Tools and settings"
        title="Tools & Settings"
        onClick={onOpenTools}
      >
        <Settings size={19} strokeWidth={1.8} aria-hidden="true" />
      </button>
    </nav>
  );
}

const SECTOR_NAMES = {
  'NW-FLANK': 'North Flank',
  'S-RIDGE': 'South Ridge',
  'E-WATER': 'East Water',
  'N-RESERVE': 'North Reserve',
};

export function sectorTitle(sector) {
  const key = String(sector || '').toUpperCase();
  return `Sector 4 — ${SECTOR_NAMES[key] || 'North Flank'}`;
}

function shortSquadName(squadId) {
  const match = String(squadId || '').match(/Squad\s+(\w+)/i);
  if (!match) return squadId || 'Sq-—';
  return `Sq-${match[1]}`;
}

function formatHm(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return IST_HM.format(new Date());
  return IST_HM.format(date);
}

function squadStatus(squad, selected, riskLevel) {
  if (selected || riskLevel === 'TRAP' || (squad.containmentPercent ?? 0) >= 50) {
    return { label: 'ENGAGED', tone: 'engaged', eta: 'On Station' };
  }
  const pathLength = squad.deploymentPath?.length ?? 0;
  if ((squad.containmentPercent ?? 0) > 0 || pathLength > 1) {
    const etaMin = Math.max(1, Math.round(((Math.max(pathLength, 2) - 1) * 100) / 80));
    return { label: 'EN ROUTE', tone: 'enroute', eta: `${etaMin} min` };
  }
  return { label: 'STANDBY', tone: 'standby', eta: 'Ready' };
}

export function IncidentInspector({
  plan,
  agents,
  tick,
  sectorName,
  selectedSquadId,
  onSelectSquad,
  windSpeed,
  windDeg,
  onWindSpeedChange,
  onWindDegChange,
  minutes,
  onMinutesChange,
  weather,
  offlineSyncStatus,
  collapsed: collapsedProp,
  onToggleCollapse,
}) {
  const [collapsedState, setCollapsedState] = useState(false);
  const [tuningOpen, setTuningOpen] = useState(false);
  const collapsed = collapsedProp ?? collapsedState;
  const toggleCollapsed = () => {
    if (onToggleCollapse) onToggleCollapse();
    else setCollapsedState((value) => !value);
  };

  const squads = plan?.squads || [];
  const tankers = plan?.tankers || [];
  const risks = agents?.squadRisks || [];

  const tempC = weather?.temperatureC ?? 32;
  const humidity = weather?.relativeHumidity ?? 41;
  const fuelMoisture =
    weather?.rainfallMm != null
      ? Math.max(2, Math.min(30, 8.5 + Number(weather.rainfallMm) * 2))
      : 8.5;

  const timeline = useMemo(() => {
    const entries = [];
    const firstSquad = squads[0];
    const planTime = plan?.generatedAt;
    if (firstSquad) {
      entries.push({
        time: formatHm(planTime),
        text: `${firstSquad.squadId} established anchor point`,
      });
    }
    const tanker = tankers[0];
    if (tanker) {
      entries.push({
        time: formatHm(planTime),
        text: `Water Tanker WT-01 deployed to ${tanker.name || 'road node'}`,
      });
    }
    const alert = agents?.alerts?.[0];
    if (alert?.message) {
      entries.push({ time: formatHm(planTime), text: alert.message });
    }
    const bytes = offlineSyncStatus?.bytes ?? tick?.stepD?.packetBytes;
    if (bytes) {
      entries.push({
        time: formatHm(offlineSyncStatus?.savedAt || new Date().toISOString()),
        text: `Offline packet cached · ${(bytes / 1024).toFixed(1)} KB`,
      });
    }
    if (!entries.length) {
      entries.push({
        time: formatHm(planTime),
        text: `Containment plan #${plan?.runId ?? 0} · ${plan?.containmentPercent ?? 0}% coverage`,
      });
    }
    return entries.slice(0, 4);
  }, [squads, tankers, plan, agents, offlineSyncStatus, tick]);

  if (collapsed) {
    return (
      <aside className="vn-inspector vn-inspector--collapsed" aria-label="Incident Inspector">
        <button
          type="button"
          className="vn-inspector__toggle"
          onClick={toggleCollapsed}
          aria-expanded={false}
          aria-label="Expand Incident Inspector"
          title="Expand Incident Inspector"
        >
          <ChevronDown size={17} aria-hidden="true" />
        </button>
      </aside>
    );
  }

  return (
    <aside className="vn-inspector" aria-label="Incident Inspector">
      <div className="vn-inspector__header">
        <div>
          <h2 className="vn-inspector__title">Incident Inspector</h2>
          <div className="vn-inspector__sub">{sectorName}</div>
        </div>
        <button
          type="button"
          className="vn-inspector__toggle"
          onClick={toggleCollapsed}
          aria-expanded={true}
          aria-label="Collapse Incident Inspector"
          title="Collapse Incident Inspector"
        >
          <ChevronUp size={17} aria-hidden="true" />
        </button>
      </div>

      <section className="vn-card">
        <div className="vn-card__head">
          <h3 className="vn-card__title">
            <Wind size={15} aria-hidden="true" /> Environmental / Wind
          </h3>
          <button
            type="button"
            className={`vn-card__iconbtn ${tuningOpen ? 'vn-card__iconbtn--active' : ''}`}
            onClick={() => setTuningOpen((value) => !value)}
            aria-expanded={tuningOpen}
            aria-label="Adjust wind and timeline"
            title="Adjust wind & timeline"
          >
            <Compass size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="vn-env-row">
          <span>Wind</span>
          <strong>
            {windSpeed} km/h {bearingLabel(windDeg)}
          </strong>
        </div>
        <div className="vn-env-row">
          <span>Temp</span>
          <strong>{tempC}°C</strong>
        </div>
        <div className="vn-env-row">
          <span>Humidity</span>
          <strong>{humidity}%</strong>
        </div>
        <div className="vn-env-row">
          <span>Fuel Moisture</span>
          <strong>{Number(fuelMoisture).toFixed(1)}%</strong>
        </div>

        {tuningOpen && (
          <div className="vn-env-tune">
            <label className="vn-slider">
              <span className="vn-slider__head">
                <span>Wind Speed</span>
                <strong>{windSpeed} km/h</strong>
              </span>
              <input
                type="range"
                min={0}
                max={60}
                step={1}
                value={windSpeed}
                onChange={(e) => onWindSpeedChange?.(Number(e.target.value))}
                aria-label="Wind speed"
              />
            </label>
            <label className="vn-slider">
              <span className="vn-slider__head">
                <span>Wind Direction</span>
                <strong>
                  {windDeg}° {bearingLabel(windDeg)}
                </strong>
              </span>
              <input
                type="range"
                min={0}
                max={360}
                step={5}
                value={windDeg}
                onChange={(e) => onWindDegChange?.(Number(e.target.value))}
                aria-label="Wind direction"
              />
            </label>
            <label className="vn-slider">
              <span className="vn-slider__head">
                <span>Timeline</span>
                <strong>{minutes} min</strong>
              </span>
              <input
                type="range"
                min={0}
                max={120}
                step={1}
                value={minutes}
                onChange={(e) => onMinutesChange?.(Number(e.target.value))}
                aria-label="Timeline scrubber"
              />
            </label>
          </div>
        )}
      </section>

      <section className="vn-card">
        <div className="vn-card__head">
          <h3 className="vn-card__title">
            <Users size={15} aria-hidden="true" /> Squad Deployment
          </h3>
        </div>
        <div className="vn-squad-wrap">
          <table className="vn-squad-table">
            <thead>
              <tr>
                <th>Unit</th>
                <th>Status</th>
                <th>Personnel</th>
                <th>ETA</th>
              </tr>
            </thead>
            <tbody>
              {squads.map((squad) => {
                const selected = squad.squadId === selectedSquadId;
                const risk = risks.find((item) => item.squadId === squad.squadId);
                const status = squadStatus(squad, selected, risk?.level || squad.escapeAlertLevel);
                return (
                  <tr
                    key={squad.squadId}
                    className={selected ? 'is-active' : ''}
                    onClick={() => onSelectSquad?.(squad.squadId)}
                    title={`${squad.squadId} • ${squad.sector} • ${squad.task}`}
                  >
                    <td>{shortSquadName(squad.squadId)}</td>
                    <td>
                      <span className={`vn-squad__status vn-squad__status--${status.tone}`}>
                        {status.label}
                      </span>
                    </td>
                    <td>{squad.crew ?? 4} pax</td>
                    <td>{status.eta}</td>
                  </tr>
                );
              })}
              {tankers.map((tanker, index) => (
                <tr key={tanker.id || `tanker-${index}`} className="vn-squad-row--static">
                  <td>WT-0{index + 1}</td>
                  <td>
                    <span className="vn-squad__status vn-squad__status--deployed">DEPLOYED</span>
                  </td>
                  <td>2 pax</td>
                  <td>On Station</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="vn-card">
        <div className="vn-card__head">
          <h3 className="vn-card__title">
            <Phone size={15} aria-hidden="true" /> Comms / Timeline
          </h3>
        </div>
        <ul className="vn-timeline">
          {timeline.map((entry, index) => (
            <li key={`${entry.time}-${index}`}>
              <span className="vn-timeline__time">{entry.time}</span>
              <span>· {entry.text}</span>
            </li>
          ))}
        </ul>
      </section>
    </aside>
  );
}

function riskWord(level) {
  if (level === 'SAFE') return 'LOW';
  if (level === 'WARNING') return 'MODERATE';
  if (level === 'TRAP') return 'HIGH';
  return 'UNKNOWN';
}

export function StatusBar({
  tick,
  plan,
  agents,
  modelInfo,
  offlineSyncStatus,
  activeAlertLevel,
  activeRoute,
  device,
  isOnline,
  fogMode,
}) {
  const inferenceMs =
    tick?.metrics?.inferenceMs ?? tick?.stepA?.inferenceMs ?? modelInfo?.inferenceMs ?? 0;
  const uncertaintyPct =
    tick?.metrics?.uncertaintyAfter != null
      ? tick.metrics.uncertaintyAfter * 100
      : agents?.uncertainty?.after != null
        ? agents.uncertainty.after * 100
        : agents?.uncertainty?.reductionPercent ?? 0;
  const firelineCells = plan?.fireline?.length ?? 0;
  const containment = plan?.containmentPercent ?? 0;
  const bearing = Math.round(activeRoute?.nextBearing ?? 0);
  const distanceKm = ((activeRoute?.distanceMeters ?? 0) / 1000).toFixed(1);
  const bytes = offlineSyncStatus?.bytes ?? tick?.stepD?.packetBytes ?? 0;
  const cacheKb = (Number(bytes) / 1024).toFixed(1);
  const synced = Boolean(isOnline) && !fogMode;

  return (
    <footer className="vn-statusbar" aria-label="Telemetry status">
      <div className="vn-statusbar__item">
        <span className="vn-statusbar__label">INFERENCE:</span>
        <span className="vn-statusbar__value">{Number(inferenceMs).toFixed(1)} ms</span>
      </div>
      <div className="vn-statusbar__item">
        <span className="vn-statusbar__label">UNCERTAINTY:</span>
        <span className="vn-statusbar__value">{Number(uncertaintyPct).toFixed(1)}%</span>
      </div>
      <div className="vn-statusbar__item">
        <span className="vn-statusbar__label">FIRELINE CELLS:</span>
        <span className="vn-statusbar__value">{firelineCells} ACTIVE</span>
      </div>
      <div className="vn-statusbar__item">
        <span className="vn-statusbar__label">CONTAINMENT:</span>
        <span className="vn-statusbar__value">{containment}%</span>
      </div>
      <div className="vn-statusbar__item">
        <span className="vn-statusbar__label">ESCAPE RISK:</span>
        <span className="vn-statusbar__value">
          {riskWord(activeAlertLevel)} · {bearing}° {bearingLabel(bearing)} · {distanceKm} km
        </span>
      </div>
      <div className="vn-statusbar__item">
        <span className="vn-statusbar__label">OFFLINE CACHE:</span>
        <span className="vn-statusbar__value">
          {cacheKb} KB {synced ? 'SYNCED' : 'CACHED'}
        </span>
      </div>
      <div className="vn-statusbar__item">
        <span className="vn-statusbar__label">BATTERY:</span>
        <span className="vn-statusbar__value">{device.batteryPercent}%</span>
      </div>
    </footer>
  );
}

export function ToolsDrawer({
  open,
  onClose,
  dataMode,
  onDataModeChange,
  modelStatus,
  tabs,
  activeTab,
  onSelectTab,
  squadCount,
  onSquadCountChange,
  tankerCount,
  onTankerCountChange,
  onRunOptimizer,
  fogMode,
  onToggleFog,
  onResetDemo,
  voiceEnabled,
  onToggleVoice,
}) {
  if (!open) return null;
  return (
    <>
      <div className="vn-tools-backdrop" onClick={onClose} aria-hidden="true" />
      <aside className="vn-tools" role="dialog" aria-label="Tools and settings">
        <div className="vn-tools__head">
          <h2 className="vn-tools__title">Tactical Console</h2>
          <button type="button" className="vn-iconbtn" onClick={onClose} aria-label="Close tools">
            <span aria-hidden="true">✕</span>
          </button>
        </div>

        <DataModeSwitcher
          dataMode={dataMode}
          onChange={onDataModeChange}
          modelStatus={modelStatus}
        />

        <section className="vn-tools__section">
          <div className="vn-tools__label">All Views</div>
          <div className="vn-tools__views">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = tab.id === activeTab;
              return (
                <button
                  key={tab.id}
                  type="button"
                  className={`vn-tools__view ${active ? 'vn-tools__view--active' : ''}`}
                  onClick={() => {
                    onSelectTab(tab.id);
                    onClose();
                  }}
                >
                  <Icon size={15} aria-hidden="true" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="vn-tools__section">
          <div className="vn-tools__label">Resources</div>
          <label className="vn-slider">
            <span className="vn-slider__head">
              <span>Field units to deploy</span>
              <strong>{squadCount}</strong>
            </span>
            <input
              className="unit-count-input"
              type="number"
              min={0}
              step={1}
              value={squadCount}
              onChange={(e) => onSquadCountChange(e.target.value)}
              aria-label="Field units to deploy"
            />
          </label>
          <label className="vn-slider">
            <span className="vn-slider__head">
              <span>Water tankers to deploy</span>
              <strong>{tankerCount}</strong>
            </span>
            <input
              className="unit-count-input"
              type="number"
              min={0}
              step={1}
              value={tankerCount}
              onChange={(e) => onTankerCountChange(e.target.value)}
              aria-label="Water tankers to deploy"
            />
          </label>
          <div className="section-kicker">Units stay out of the scenario until deployed; tanker count uses available staging nodes.</div>
          <button type="button" className="btn btn--primary btn--block" onClick={onRunOptimizer}>
            Deploy Units to Simulation
          </button>
        </section>

        <section className="vn-tools__section">
          <div className="vn-tools__label">Actions</div>
          <div className="vn-tools__actions">
            <button
              type="button"
              className={`btn ${fogMode ? 'btn--danger-soft' : 'btn--ghost'}`}
              onClick={onToggleFog}
            >
              <Cloud size={14} aria-hidden="true" />
              {fogMode ? 'Clear Fog / Blackout' : 'Simulate Fog / Blackout'}
            </button>
            <button type="button" className="btn btn--ghost" onClick={onResetDemo}>
              <RotateCcw size={14} aria-hidden="true" />
              Reset Demo
            </button>
            <button type="button" className="btn btn--ghost" onClick={onToggleVoice}>
              {voiceEnabled ? 'Voice: ON' : 'Voice: OFF'}
            </button>
          </div>
        </section>
      </aside>
    </>
  );
}

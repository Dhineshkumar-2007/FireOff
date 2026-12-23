import React from 'react';
import {
  Activity,
  BrainCircuit,
  Cloud,
  Cpu,
  Flame,
  Map as MapIcon,
  Radio,
  Satellite,
  Shield,
  Siren,
  TerminalSquare,
  Users,
} from 'lucide-react';

export const PRIMARY_VIEWS = [
  {
    id: 'twin',
    step: '1',
    label: 'AI Command Twin',
    shortLabel: 'Command Twin',
    sub: 'Predict · Recon · Optimize',
    icon: MapIcon,
  },
  {
    id: 'field',
    step: '2',
    label: 'Field Squad Edge HUD',
    shortLabel: 'Field HUD',
    sub: 'Airplane Mode escape',
    icon: Users,
  },
  {
    id: 'metrics',
    step: '3',
    label: 'AI & Optimization Metrics',
    shortLabel: 'AI Metrics',
    sub: 'Latency · uncertainty · NSGA-II',
    icon: Cpu,
  },
];

// Backwards-compatible export for any legacy callers.
export const MODE_TABS = [
  {
    id: 'command',
    label: 'COMMAND CENTER',
    sub: 'Range Officer View',
    icon: Shield,
  },
  {
    id: 'field',
    label: 'FIELD SQUAD HUD',
    sub: 'Ground Crew · Offline',
    icon: Users,
  },
];

export const COMMAND_NAV_TABS = [
  { id: 'tactical', label: 'Tactical Map', shortLabel: 'Map', icon: MapIcon },
  { id: 'deploy', label: 'Deployment', shortLabel: 'Deploy', icon: Shield },
  { id: 'sms', label: 'SMS Dispatch', shortLabel: 'SMS', icon: TerminalSquare },
  { id: 'forecast', label: 'Forecast', shortLabel: 'Forecast', icon: BrainCircuit },
  { id: 'viirs', label: 'VIIRS Detection', shortLabel: 'VIIRS', icon: Satellite },
  { id: 'incidents', label: 'Incidents', shortLabel: 'Incidents', icon: Satellite },
  { id: 'decisions', label: 'Decisions', shortLabel: 'Decisions', icon: Cpu },
  { id: 'resources', label: 'Resources', shortLabel: 'Resources', icon: Users },
  { id: 'ai', label: 'AI Explain', shortLabel: 'AI', icon: Cpu },
  { id: 'telemetry', label: 'Telemetry', shortLabel: 'Telemetry', icon: Activity },
];
export const FIELD_NAV_TABS = [
  { id: 'hud', label: 'Squad Escape HUD', shortLabel: 'Squad HUD', icon: Radio },
  { id: 'packet', label: 'Offline Packet', shortLabel: 'Packet', icon: TerminalSquare },
];

export function CommandBar({
  isOnline,
  onSos,
  fogMode = false,
  onToggleFog,
  offlineCacheReady = false,
}) {
  const effectiveOnline = Boolean(isOnline) && !fogMode;
  return (
    <header className="command-bar">
      <div className="brand-lockup">
        <div className="brand-mark" aria-hidden="true">
          <Flame size={20} color="#fb923c" strokeWidth={2.2} />
        </div>
        <div style={{ minWidth: 0 }}>
          <h1 className="brand-title">VanRakshak Edge // Mission 01: The Fireline</h1>
          <div className="brand-subtitle">
            Sector: Doddabetta-04 • Ooty geo-mesh • 4km × 4km
            {offlineCacheReady ? ' • EDGE PACKET CACHED' : ''}
          </div>
        </div>
      </div>

      <div className="command-actions">
        <div
          className={`connectivity-pill ${effectiveOnline ? 'connectivity-pill--online' : 'connectivity-pill--offline'}`}
          title={
            effectiveOnline
              ? 'Network telemetry link active'
              : fogMode
                ? 'Simulated comms blackout / Airplane Mode edge operation'
                : 'Offline Airplane Mode edge operation'
          }
          data-testid="network-status"
          aria-label={effectiveOnline ? 'ONLINE: TELEMETRY SYNCED' : 'OFFLINE: EDGE AIRPLANE MODE'}
        >
          <span className="status-dot" aria-hidden="true" />
          <span className="desktop-only">{effectiveOnline ? 'ONLINE: TELEMETRY SYNCED' : 'OFFLINE: EDGE AIRPLANE MODE'}</span>
          <span className="mobile-only">{effectiveOnline ? 'ONLINE' : 'OFFLINE'}</span>
        </div>

        <button
          type="button"
          className={`btn btn--fog ${fogMode ? 'btn--fog-active' : ''}`}
          onClick={onToggleFog}
          aria-pressed={fogMode}
          title="Simulate dense fog and comms blackout (Airplane Mode edge test)"
        >
          <Cloud size={15} aria-hidden="true" style={{ marginRight: 6, verticalAlign: '-3px' }} />
          <span className="desktop-only">Simulate Fog / Comms Blackout</span>
          <span className="mobile-only">Fog</span>
        </button>

        <button
          type="button"
          className="btn btn--sos"
          onClick={onSos}
          title="Fire urgent vibration and offline voice alert"
        >
          <Siren size={15} aria-hidden="true" style={{ marginRight: 6, verticalAlign: '-2px' }} />
          <span className="desktop-only">SOS / Test Trap Alert</span>
          <span className="mobile-only">SOS</span>
        </button>
      </div>
    </header>
  );
}

export function DataModeSwitcher({ dataMode, onChange, modelStatus }) {
  const options = [
    {
      id: 'simulation',
      label: 'SIMULATION MODE',
      sub: 'SIMULATED • local digital twin only',
      icon: Flame,
    },
    {
      id: 'real',
      label: 'REAL DATA MODE',
      sub: 'OBSERVED feeds + PREDICTED layers',
      icon: Satellite,
    },
  ];
  const modelLabel = modelStatus?.model_status || 'UNTRAINED_MODEL';
  return (
    <div className="data-mode-bar">
      <span className="data-mode-bar__label">Data Source</span>
      <div className="data-mode-switch" role="group" aria-label="Data source mode">
        {options.map((option) => {
          const Icon = option.icon;
          const active = option.id === dataMode;
          return (
            <button
              key={option.id}
              type="button"
              className={`data-mode-switch__btn ${active ? 'data-mode-switch__btn--active' : ''}`}
              onClick={() => onChange(option.id)}
              aria-pressed={active}
            >
              <Icon size={13} aria-hidden="true" />
              <span>
                <strong>{option.label}</strong>
                <small>{option.sub}</small>
              </span>
            </button>
          );
        })}
      </div>
      <span className={`data-mode-status data-mode-status--${modelLabel.toLowerCase()}`}>
        MODEL: {modelLabel} • {modelStatus?.validated_on_nilgiris ? 'VALIDATED' : 'NOT VALIDATED'}
      </span>
    </div>
  );
}

/**
 * Top-level segmented switch: AI Command Twin | Field Squad Edge HUD | AI Metrics.
 */
export function ModeSwitcher({ mode, primaryView, onChange }) {
  const activeView = primaryView || (mode === 'field' ? 'field' : 'twin');
  return (
    <div className="mode-bar">
      <div className="mode-bar__inner">
        <span className="mode-bar__label">Mission View</span>
        <div className="mode-switch mode-switch--three" role="group" aria-label="Mission view">
          {PRIMARY_VIEWS.map((option) => {
            const Icon = option.icon;
            const active = option.id === activeView;
            return (
              <button
                key={option.id}
                type="button"
                className={`mode-switch__btn ${active ? 'mode-switch__btn--active' : ''}`}
                onClick={() => onChange(option.id)}
                aria-pressed={active}
              >
                <span className="mode-step" aria-hidden="true">{option.step}</span>
                <Icon size={15} strokeWidth={active ? 2.5 : 2} aria-hidden="true" />
                <span className="mode-switch__text">
                  <strong className="desktop-only">{`${option.step}. ${option.label}`}</strong>
                  <strong className="mobile-only">{`${option.step}. ${option.shortLabel}`}</strong>
                  <small className="desktop-only">{option.sub}</small>
                </span>
              </button>
            );
          })}
        </div>
        <span className="mode-bar__hint">Closed-loop edge twin • offline-first packets</span>
      </div>
    </div>
  );
}

export function NavTabs({ tabs, activeTab, onChange }) {
  return (
    <nav className="nav-tabs" aria-label="Primary views">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const active = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            type="button"
            className={`nav-tab ${active ? 'nav-tab--active' : ''}`}
            onClick={() => onChange(tab.id)}
            aria-current={active ? 'page' : undefined}
            title={tab.label}
          >
            <Icon size={18} strokeWidth={active ? 2.4 : 1.9} aria-hidden="true" />
            <span className="nav-tab__label">
              <span className="desktop-only">{tab.label}</span>
              <span className="mobile-only">{tab.shortLabel}</span>
            </span>
          </button>
        );
      })}
    </nav>
  );
}

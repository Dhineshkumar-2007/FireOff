import React from 'react';
import {
  Activity,
  Flame,
  Map as MapIcon,
  Radio,
  Siren,
  TerminalSquare,
} from 'lucide-react';

export const NAV_TABS = [
  { id: 'tactical', label: 'Tactical Map', shortLabel: 'Map', icon: MapIcon },
  { id: 'fog', label: 'Fog HUD', shortLabel: 'Fog HUD', icon: Radio },
  { id: 'sms', label: 'SMS Dispatch', shortLabel: 'SMS', icon: TerminalSquare },
  { id: 'telemetry', label: 'Telemetry', shortLabel: 'Telemetry', icon: Activity },
];

export function CommandBar({ isOnline, onSos }) {
  return (
    <header className="command-bar">
      <div className="brand-lockup">
        <div className="brand-mark" aria-hidden="true">
          <Flame size={20} color="#fb923c" strokeWidth={2.2} />
        </div>
        <div style={{ minWidth: 0 }}>
          <h1 className="brand-title">VanRakshak Edge</h1>
          <div className="brand-subtitle">Sector: Doddabetta-04 • 4km × 4km</div>
        </div>
      </div>

      <div className="command-actions">
        <div
          className={`connectivity-pill ${isOnline ? 'connectivity-pill--online' : 'connectivity-pill--offline'}`}
          title={isOnline ? 'Connected to network' : 'Offline field mode'}
        >
          <span className="status-dot" aria-hidden="true" />
          <span>{isOnline ? 'ONLINE • SYNC READY' : 'OFFLINE • AIRPLANE EDGE MODE'}</span>
        </div>
        <button type="button" className="btn btn--sos" onClick={onSos} title="Fire urgent vibration and offline voice alert">
          <Siren size={15} aria-hidden="true" style={{ marginRight: 6, verticalAlign: '-2px' }} />
          SOS / Test Trap Alert
        </button>
      </div>
    </header>
  );
}

export function NavTabs({ activeTab, onChange }) {
  return (
    <nav className="nav-tabs" aria-label="Primary views">
      {NAV_TABS.map((tab) => {
        const Icon = tab.icon;
        const active = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            type="button"
            className={`nav-tab ${active ? 'nav-tab--active' : ''}`}
            onClick={() => onChange(tab.id)}
            aria-current={active ? 'page' : undefined}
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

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
  voiceEnabled = true,
  onToggleVoice,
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
            Sector: Mudumalai-04 • Nilgiris forest • 4km × 4km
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
        <button
          type="button"
          className={`btn btn--voice ${voiceEnabled ? 'btn--voice-active' : 'btn--voice-off'}`}
          onClick={onToggleVoice}
          aria-pressed={voiceEnabled}
          title={voiceEnabled ? 'Voice alerts enabled' : 'Voice alerts disabled'}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width={15}
            height={15}
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
            style={{ marginRight: 6, verticalAlign: '-2px' }}
          >
            <path d="M18 8h-1.2A5.986 5.986 0 0 0 14 5.972a5.988 5.988 0 0 0-.472-.063l-.187.057c-.162.052-.307.13-.427.23a5.968 5.968 0 0 1-.599-.175l-.182-.065a4.946 4.946 0 0 0-1.406 1.1l-.622.605a4.968 4.968 0 0 1-1.078 1.76l.229.235a6.014 6.014 0 0 0 1.834 2.2l.247.1a3.95 3.95 0 0 1-.952 1.05l-.187-.067a3.977 3.977 0 0 0-1.168-.5l-.158-.053a6.013 6.013 0 0 1-.591-1.395l-.165-.153a4.976 4.976 0 0 0-.198-.37l-.214-.228a7.027 7.027 0 0 1-.132-1.087l-.245-.264a3.547 3.547 0 0 0-.789-1.085l-.167-.118a4.007 4.007 0 0 1-.032-.446l-.184-.148a7.054 7.054 0 0 1-.028-1.113l-.168-.142a3.567 3.567 0 0 0-.766-1.015l-.171-.108a5.998 5.998 0 0 1-.288-1.05l-.158-.097a5.969 5.969 0 0 1-.186-.334l-.144-.135a4.015 4.015 0 0 1-.011-.458l-.155-.158a7.047 7.047 0 0 1-.01-.468l-.149-.154a3.583 3.583 0 0 0-.789-.983l-.165-.098a5.99 5.99 0 0 1-.256-.953l-.128-.116a4.032 4.032 0 0 1-.032-.467l-.155-.153a7.063 7.063 0 0 1-.004-.475l-.148-.15a3.604 3.604 0 0 0-.789-.96l-.162-.094a6.009 6.009 0 0 1-.251-.942l-.116-.118a3.629 3.629 0 0 0-.774-1.017l-.156-.095a5.996 5.996 0 0 1-.26-.943l-.122-.114a4.047 4.047 0 0 1-.033-.468l-.151-.155a7.077 7.077 0 0 1-.005-.477l-.149-.151a3.639 3.639 0 0 0-.79-.971l-.16-.094a6.018 6.018 0 0 1-.255-.951l-.113-.113a3.65 3.65 0 0 0-.782-1.006l-.147-.088a5.997 5.997 0 0 1-.254-.944l-.118-.111a4.061 4.061 0 0 1-.033-.47l-.15-.153a7.086 7.086 0 0 1-.004-.478l-.147-.151a3.659 3.659 0 0 0-.786-.962l-.158-.093a5.997 5.997 0 0 1-.254-.944l-.119-.111a4.069 4.069 0 0 1-.033-.469l-.149-.15a3.672 3.672 0 0 0-.787-.968l-.156-.092a6.025 6.025 0 0 1-.253-.95l-.112-.112a3.68 3.68 0 0 0-.778-1.002l-.151-.089a5.999 5.999 0 0 1-.253-.945l-.118-.111a4.076 4.076 0 0 1-.033-.471l-.149-.15a3.688 3.688 0 0 0-.787-.972l-.154-.091a6.031 6.031 0 0 1-.25-.954l-.111-.111a3.697 3.697 0 0 0-.777-1.005l-.148-.087a6.038 6.038 0 0 1-.252-.955l-.11-.11a3.706 3.706 0 0 0-.775-1.01l-.147-.086a6.044 6.044 0 0 1-.25-.957l-.109-.109a3.714 3.714 0 0 0-.775-1.011l-.146-.086a6.048 6.048 0 0 1-.25-.958l-.108-.108a3.723 3.723 0 0 0-.774-1.015l-.145-.085a6.053 6.053 0 0 1-.25-.959l-.108-.108a3.73 3.73 0 0 0-.773-1.016l-.144-.085a6.059 6.059 0 0 1-.25-.96l-.107-.107a3.74 3.74 0 0 0-.772-1.017l-.143-.084a6.064 6.064 0 0 1-.25-.96l-.106-.106a3.748 3.748 0 0 0-.772-1.018l-.142-.083a6.07 6.07 0 0 1-.25-.961l-.105-.105a3.756 3.756 0 0 0-.771-1.019l-.141-.083a6.075 6.075 0 0 1-.25-.962l-.104-.104a3.764 3.764 0 0 0-.77-1.02l-.14-.082a6.08 6.08 0 0 1-.25-.963l-.103-.103a3.772 3.772 0 0 0-.769-1.022l-.139-.082a6.077 6.077 0 0 1-.25-.964l-.102-.102a3.78 3.78 0 0 0-.768-1.024l-.137-.081a6.082 6.082 0 0 1-.25-.965l-.101-.101a3.788 3.788 0 0 0-.767-1.026l-.136-.08a6.088 6.088 0 0 1-.25-.967l-.1-.1a3.795 3.795 0 0 0-.767-1.028l-.135-.08a6.093 6.093 0 0 1-.25-.968l-.099-.099a3.799 3.799 0 0 0-.766-1.03l-.098-.098a6.098 6.098 0 0 1-.25-.97l-.098-.098a3.805 3.805 0 0 0-.765-1.032l-.097-.097a6.103 6.103 0 0 1-.25-.972l-.097-.097a3.81 3.81 0 0 0-.764-1.034l-.096-.096"/>
          </svg>
          <span className="desktop-only">{voiceEnabled ? 'Voice: ON' : 'Voice: OFF'}</span>
          <span className="mobile-only">{voiceEnabled ? 'ON' : 'OFF'}</span>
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
  // Determine model label with proper provenance display
  function modelStatusLabel(status) {
    if (!status) return 'UNTRAINED_MODEL';
    const s = status.model_status || '';
    if (s === 'TRAINED_MODEL') return 'TRAINED_MODEL';
    if (s === 'DEMO_MODEL') return 'DEMO_MODEL';
    return 'UNTRAINED_MODEL';
  }

  const modelLabel = modelStatusLabel(modelStatus);
  const dataProvenance = modelStatus?.data_provenance || 'UNKNOWN';
  const isValidated = modelStatus?.validated_on_nilgiris;
  const isDemo = modelStatus?.data_status && modelStatus.data_status.includes('DEMO');
  const isReal = modelStatus?.data_status && !isDemo;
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
        MODEL: {modelLabel}•{' '}{isReal && !isValidated ? 'REAL DATA • NOT VALIDATED' : isDemo ? 'SYNTHETIC DEMO • NOT REAL-WORLD VALIDATED' : isValidated ? 'VALIDATED' : 'NOT VALIDATED'}{' '}
        {modelStatus?.warnings?.length > 0 && (
          <small className="model-warnings">
            {modelStatus.warnings[0]}
          </small>
        )}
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

export function NavTabs({ tabs, activeTab, onChange, vertical = false }) {
  return (
    <nav className={`nav-tabs${vertical ? ' nav-tabs--vertical' : ''}`} aria-label="Primary views">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const active = tab.id === activeTab;
        return (
          <div
            key={tab.id}
            style={{
              margin: vertical ? '0 4px 0 0' : '0 0 0 8px',
            }}
          >
            {vertical ? (
              <button
                type="button"
                className={`nav-tab--vertical ${active ? 'nav-tab--vertical--active' : ''}`}
                onClick={() => onChange(tab.id)}
                aria-current={active ? 'page' : undefined}
                title={tab.label}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '8px 12px',
                  borderRadius: '12px',
                  background: 'transparent',
                  border: '1px solid transparent',
                  color: 'var(--muted)',
                  cursor: 'pointer',
                  fontSize: '0.72rem',
                  transition: 'color 120ms ease, background 120ms ease, border-color 120ms ease',
                }}
              >
                <Icon size={18} strokeWidth={active ? 2.4 : 1.9} aria-hidden="true" />
                <span className="nav-tab__label">
                  <span className="desktop-only">{tab.label}</span>
                  <span className="mobile-only">{tab.shortLabel}</span>
                </span>
              </button>
            ) : (
              <button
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
            )}
          </div>
        );
      })}
    </nav>
  );
}

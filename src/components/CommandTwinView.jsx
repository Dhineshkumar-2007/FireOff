import React, { useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crosshair,
  Droplets,
  Layers,
  MapPin,
  Navigation,
  Play,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  Wind,
} from 'lucide-react';

import TacticalMap from './TacticalMap.jsx';

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function bearingLabel(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const normalized = (((Number(deg) || 0) % 360) + 360) % 360;
  return dirs[Math.round(normalized / 45) % 8];
}

function lcesTone(level) {
  if (level === 'TRAP' || level === 'UNSAFE') return 'danger';
  if (level === 'SAFE') return 'ok';
  return 'warn';
}

function AlertPill({ level }) {
  const tone =
    level === 'TRAP' || level === 'UNSAFE' ? 'offline' : level === 'SAFE' ? 'online' : 'warn';
  const text =
    level === 'TRAP'
      ? 'CANYON TRAP'
      : level === 'UNSAFE'
        ? 'ROUTE UNSAFE'
        : level === 'WARNING'
          ? 'EMBER WARNING'
          : level === 'SAFE'
            ? 'SAFE CORRIDOR'
            : 'ROUTE UNVERIFIED';
  return (
    <span className={`status-pill connectivity-pill--${tone}`}>
      <span className="status-dot" />
      {text}
    </span>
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

function SliderRow({ label, displayValue, value, min, max, step, onChange, icon: Icon }) {
  return (
    <label className="slider-row twin-slider">
      <span className="slider-row__head">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {Icon ? <Icon size={13} aria-hidden="true" /> : null}
          {label}
        </span>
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

export default function CommandTwinView({
  mapProps,
  plan,
  agents,
  tick,
  dataMode = 'simulation',
  selectedSquadId = '',
  onSelectSquad,
  // SMS
  smsText,
  onSmsTextChange,
  onTriggerSms,
  onSampleMudumalaiAlert,
  lastSmsResult,
  // timeline / wind / map interaction
  minutes,
  onMinutesChange,
  windSpeed,
  onWindSpeedChange,
  windDeg,
  onWindDegChange,
  interactionMode,
  onInteractionModeChange,
  // resources
  squadCount,
  onSquadCountChange,
  tankerCount,
  onTankerCountChange,
  onRunOptimizer,
  // misc actions
  onResetDemo,
  onSos,
  routeResult,
  isOnline = true,
  fogMode = false,
  onToggleFog,
  offlineSyncStatus = null,
}) {
  const [drawerCollapsed, setDrawerCollapsed] = useState(false);

  const squads = plan?.squads || [];
  const risks = agents?.squadRisks || [];
  const activeSquad =
    squads.find((squad) => squad.squadId === selectedSquadId) || squads[0] || null;
  const activeRisk =
    risks.find((risk) => risk.squadId === activeSquad?.squadId) || null;
  const rawLeadLevel =
    activeRisk?.level || activeSquad?.escapeAlertLevel || mapProps?.safetyStatus || 'UNKNOWN';
  const leadLevel =
    rawLeadLevel === 'SAFE' && mapProps?.safetyStatus && mapProps.safetyStatus !== 'SAFE'
      ? 'UNKNOWN'
      : rawLeadLevel;
  const uncertainty = agents?.uncertainty || {};
  const stepA = tick?.stepA || {};
  const stepC = tick?.stepC || {};
  const constraints = plan?.constraints || {};

  return (
    <section className="view-enter twin-view" aria-label="AI Command Twin">
      <div className={`twin-grid ${drawerCollapsed ? 'twin-grid--drawer-collapsed' : ''}`}>
        <div className="panel panel-pad twin-stage">
          <div className="section-header twin-header">
            <div>
              <h2 className="section-title">AI Command Twin — Live Mudumalai-04 Tactical Overlay</h2>
              <div className="section-kicker">
                Mudumalai-04 geo-mesh • 40×40 cells mapped to Lat/Lon • TF.js local inference • 100m
                resolution
              </div>
            </div>
            <div className="twin-header__badges">
              <span className={`sector-pill ${dataMode === 'real' ? 'connectivity-pill--online' : 'connectivity-pill--offline'}`}>
                {dataMode === 'real' ? 'REAL DATA • OBSERVED + PREDICTED' : 'SIMULATION • PREDICTED'}
              </span>
              {fogMode && (
                <span className="sector-pill connectivity-pill--offline">FOG / COMMS BLACKOUT</span>
              )}
              <AlertPill level={leadLevel} />
            </div>
          </div>

          <div className="map-frame twin-map-frame">
            <TacticalMap {...mapProps} />
          </div>

          <div className="info-strip twin-info-strip">
            <InfoCard
              label="Closed-Loop Step A"
              value={`${Math.round((stepA.inferenceMs ?? tick?.metrics?.inferenceMs ?? 0) * 10) / 10} ms`}
              detail={`${stepA.cells ?? 1600} cells • confidence ${Math.round((stepA.confidence ?? 0) * 100)}%`}
              tone="ok"
            />
            <InfoCard
              label="Step B · Drone Uncertainty Cut"
              value={`${Math.round(uncertainty.reductionPercent ?? 0)}%`}
              detail={`${stepA.uncertainty?.mean ?? 0} → ${uncertainty.after ?? 0} • ${agents?.observations?.length ?? 0} thermal obs`}
              tone="ok"
            />
            <InfoCard
              label="Predicted 60-min Front"
              value={`${plan?.fireline?.length ?? 0} fireline cells`}
              detail={`${plan?.barrierAnchoredCells ?? 0} barrier-anchored • ${plan?.manualCutCells ?? 0} manual cut`}
              tone={(plan?.fireline?.length ?? 0) > 0 ? 'ok' : 'warn'}
            />
            <InfoCard
              label="Step C · Containment Plan"
              value={`${plan?.containmentPercent ?? 0}% coverage`}
              detail={`LCES ${plan?.lcesCompliant ? 'verified' : 'review'} • ${squads.length} squads • ${plan?.tankers?.length ?? 0} tankers`}
              tone={plan?.lcesCompliant ? 'ok' : 'warn'}
            />
          </div>

          <div className="twin-substrip">
            <div className="twin-substrip__item">
              <Navigation size={14} aria-hidden="true" />
              <span>
                Lead escape: <strong>{Math.round(routeResult?.nextBearing ?? 0)}° {bearingLabel(routeResult?.nextBearing ?? 0)}</strong> •{' '}
                {routeResult?.distanceMeters ?? 0}m to{' '}
                {routeResult?.targetType === 'water'
                  ? 'water stream refuge (unverified fallback)'
                  : routeResult?.targetType === 'safe_exit'
                    ? 'road exit'
                    : 'no verified target'}
              </span>
            </div>
            <div className="twin-substrip__item">
              <Radio size={14} aria-hidden="true" />
              <span>
                Step D offline packet:{' '}
                <strong>
                  {offlineSyncStatus?.ready
                    ? `CACHED (${offlineSyncStatus.squads} squads • ${offlineSyncStatus.bytes} B)`
                    : `${tick?.stepD?.packetBytes ?? 0} B ready`}
                </strong>{' '}
                • {isOnline && !fogMode ? 'synced' : 'Airplane Mode'}
              </span>
            </div>
          </div>
        </div>

        <aside
          className={`panel twin-drawer ${drawerCollapsed ? 'twin-drawer--collapsed' : ''}`}
          aria-label="Tactical Drawer"
        >
          <button
            type="button"
            className="twin-drawer__toggle"
            onClick={() => setDrawerCollapsed((value) => !value)}
            aria-expanded={!drawerCollapsed}
            title={drawerCollapsed ? 'Expand Tactical Drawer' : 'Collapse Tactical Drawer'}
          >
            {drawerCollapsed ? <ChevronLeft size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
            <span className="twin-drawer__toggle-label">
              {drawerCollapsed ? 'Drawer' : 'Tactical Drawer'}
            </span>
          </button>

          {!drawerCollapsed && (
            <div className="twin-drawer__body">
              {/* FSI SMS quick input */}
              <section className="twin-section">
                <div className="twin-section__title">
                  <Send size={14} aria-hidden="true" /> FSI SMS Alert Input
                </div>
                <div className="twin-sms-box">
                  <input
                    type="text"
                    className="twin-sms-input"
                    value={smsText}
                    onChange={(e) => onSmsTextChange(e.target.value)}
                    aria-label="FSI SMS alert text"
                    placeholder="FSI Fire Alert: Lat 11.6114, Lon 76.4752, Mudumalai Grassland Edge"
                  />
                  <button
                    type="button"
                    className="btn btn--cyan btn--block"
                    onClick={onSampleMudumalaiAlert}
                  >
                    <MapPin size={14} aria-hidden="true" style={{ marginRight: 6, verticalAlign: '-2px' }} />
                    1-Click Sample Alert
                  </button>
                  <button
                    type="button"
                    className="btn btn--primary btn--block"
                    onClick={onTriggerSms}
                  >
                    Trigger FSI Alert &amp; Re-Plan
                  </button>
                  {lastSmsResult && (
                    <div className={`twin-parse ${lastSmsResult.isValid ? 'twin-parse--ok' : 'twin-parse--warn'}`}>
                      {lastSmsResult.isValid
                        ? `OBSERVED FIX • grid (${lastSmsResult.x}, ${lastSmsResult.y}) • ${lastSmsResult.rawLat ?? '--'}, ${lastSmsResult.rawLon ?? '--'}`
                        : `REJECTED — ${lastSmsResult.reason === 'OUT_OF_SECTOR' ? 'outside 4 km sector' : 'invalid coordinates'} • no fallback fix`}
                    </div>
                  )}
                </div>
              </section>

              {/* Timeline & weather */}
              <section className="twin-section">
                <div className="twin-section__title">
                  <Clock size={14} aria-hidden="true" /> Timeline &amp; Wind
                </div>
                <SliderRow
                  label="Timeline Scrubber"
                  displayValue={`${minutes} min`}
                  min={0}
                  max={120}
                  step={1}
                  value={minutes}
                  onChange={onMinutesChange}
                  icon={Clock}
                />
                <SliderRow
                  label="Wind Speed"
                  displayValue={`${windSpeed} km/h`}
                  min={0}
                  max={60}
                  step={1}
                  value={windSpeed}
                  onChange={onWindSpeedChange}
                  icon={Wind}
                />
                <SliderRow
                  label="Wind Direction"
                  displayValue={`${windDeg}° ${bearingLabel(windDeg)}`}
                  min={0}
                  max={360}
                  step={5}
                  value={windDeg}
                  onChange={onWindDegChange}
                  icon={Navigation}
                />
                <div className="mode-toggle" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className={`mode-toggle__btn ${interactionMode === 'move' ? 'mode-toggle__btn--active' : ''}`}
                    onClick={() => onInteractionModeChange('move')}
                  >
                    <Crosshair size={13} aria-hidden="true" style={{ marginRight: 5, verticalAlign: '-2px' }} />
                    Move Lead
                  </button>
                  <button
                    type="button"
                    className={`mode-toggle__btn ${interactionMode === 'fire' ? 'mode-toggle__btn--active mode-toggle__btn--active-fire' : ''}`}
                    onClick={() => onInteractionModeChange('fire')}
                  >
                    Set Ignition
                  </button>
                </div>
              </section>

              {/* Resource sliders */}
              <section className="twin-section">
                <div className="twin-section__title">
                  <SlidersHorizontal size={14} aria-hidden="true" /> Resource Allocation
                </div>
                <SliderRow
                  label="Ground Squads"
                  displayValue={`${squadCount} / 4`}
                  min={1}
                  max={4}
                  step={1}
                  value={squadCount}
                  onChange={onSquadCountChange}
                  icon={Users}
                />
                <SliderRow
                  label="Water Tankers"
                  displayValue={`${tankerCount} / 3`}
                  min={1}
                  max={3}
                  step={1}
                  value={tankerCount}
                  onChange={onTankerCountChange}
                  icon={Droplets}
                />
                <button type="button" className="btn btn--primary btn--block" onClick={onRunOptimizer}>
                  <RefreshCw size={14} aria-hidden="true" style={{ marginRight: 6, verticalAlign: '-2px' }} />
                  Re-Run AI Optimizer
                </button>
              </section>

              {/* Compact squad deployment table */}
              <section className="twin-section">
                <div className="twin-section__title">
                  <ShieldCheck size={14} aria-hidden="true" /> Squad Deployment
                </div>
                <div className="summary-table-wrap" style={{ maxHeight: 244, overflowY: 'auto' }}>
                  <table className="summary-table twin-squad-table">
                    <thead>
                      <tr>
                        <th>Sector</th>
                        <th>Task</th>
                        <th>Containment</th>
                        <th>Water Dist</th>
                        <th>LCES Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {squads.map((squad) => {
                        const risk = risks.find((item) => item.squadId === squad.squadId);
                        const rawLevel =
                          risk?.level || squad.escapeAlertLevel || 'UNKNOWN';
                        const level =
                          rawLevel === 'SAFE' &&
                          squad.safetyStatus &&
                          squad.safetyStatus !== 'SAFE'
                            ? 'UNKNOWN'
                            : rawLevel;
                        const tone = lcesTone(level);
                        const active = squad.squadId === activeSquad?.squadId;
                        return (
                          <tr
                            key={squad.squadId}
                            className={active ? 'twin-squad-row twin-squad-row--active' : 'twin-squad-row'}
                            onClick={() => onSelectSquad?.(squad.squadId)}
                          >
                            <td data-label="Sector">
                              <strong>{squad.sector}</strong>
                              <small>{squad.squadId}</small>
                            </td>
                            <td data-label="Task">{squad.task}</td>
                            <td data-label="Containment">{squad.containmentPercent ?? 0}%</td>
                            <td data-label="Water Dist">{squad.waterDistanceMeters ?? 0} m</td>
                            <td data-label="LCES Status">
                              <span className={`twin-status-badge twin-status-badge--${tone}`}>
                                {level}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="twin-constraint-note">
                  <Layers size={13} aria-hidden="true" />
                  Trap exclusion {plan?.constraints?.firelineTrapExclusions ? 'PASS' : 'CHECK'} • Slope ≤
                  22° {plan?.constraints?.firelineSlopeLimit?.pass ? 'PASS' : 'CHECK'} • Road-node
                  tankers {plan?.constraints?.tankerRoadNodesOnly ? 'PASS' : 'CHECK'}
                </div>
              </section>

              {/* Quick actions */}
              <section className="twin-section twin-section--actions">
                <button
                  type="button"
                  className={`btn ${fogMode ? 'btn--danger-soft' : 'btn--ghost'}`}
                  onClick={onToggleFog}
                >
                  {fogMode ? 'Clear Fog / Blackout' : 'Simulate Fog / Blackout'}
                </button>
                <button type="button" className="btn btn--ghost" onClick={onResetDemo}>
                  Reset Demo
                </button>
                <button type="button" className="btn btn--danger-soft" onClick={onSos}>
                  <AlertTriangle size={13} aria-hidden="true" style={{ marginRight: 5, verticalAlign: '-2px' }} />
                  Test Trap Alert
                </button>
              </section>
              <div className="twin-drawer__foot">
                <span>
                  <Play size={12} aria-hidden="true" /> Tick {plan?.runId ?? 0} •{' '}
                  {Math.round(stepC.bestLoss ?? 0)} loss • {(stepC.firelineCells ?? 0)} cuts •{' '}
                  {constraints.escapeRoutesVerified ? 'A* verified' : 'A* pending'}
                </span>
              </div>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}

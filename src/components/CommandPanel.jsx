import React, { useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { CheckCircle2, Cpu, Download, Radio, TriangleAlert } from 'lucide-react';

function formatMeters(value) {
  const n = Math.max(0, Math.round(Number(value) || 0));
  return n >= 1000 ? `${(n / 1000).toFixed(1)} km` : `${n} m`;
}

function statusTone(status) {
  if (status === 'CHECK') return 'danger';
  if (status === 'CAUTION') return 'warn';
  return 'ok';
}

export function PacketPanel({ plan, selectedSquadId, onSelectSquad, packet, onExportPacket }) {
  const [copied, setCopied] = useState(false);
  const squadIds = plan?.squads?.map((s) => s.squadId) || [];
  const compactJson = useMemo(() => (packet ? JSON.stringify(packet) : ''), [packet]);

  const copyPacket = async () => {
    if (!compactJson) return;
    try {
      await navigator.clipboard?.writeText(compactJson);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  const downloadPacket = () => {
    if (!packet) return;
    const blob = new Blob([JSON.stringify(packet, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `fire-off-${packet.squad.replace(/\s+/g, '-').toLowerCase()}-offline.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="panel panel-pad" aria-label="Offline squad packet">
      <div className="section-header">
        <div>
          <h2 className="section-title">Offline Squad Packet</h2>
          <div className="section-kicker">Compact JSON + QR payload for Airplane Mode handoff</div>
        </div>
        <span className="sector-pill connectivity-pill--offline">NO NETWORK REQUIRED</span>
      </div>

      <div className="packet-controls">
        <label className="field-label">
          <span>Squad</span>
          <select
            className="field-select"
            value={selectedSquadId}
            onChange={(e) => onSelectSquad(e.target.value)}
          >
            {squadIds.map((id) => (
              <option key={id} value={id}>{id}</option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn--primary" onClick={onExportPacket}>
          Export Offline Squad Packet
        </button>
      </div>

      {packet ? (
        <div className="packet-output">
          <div className="qr-frame" aria-label="Offline packet QR code">
            <QRCodeSVG
              value={compactJson}
              size={122}
              bgColor="#020617"
              fgColor="#67e8f9"
              level="M"
              marginSize={1}
              title={`${packet.squad} offline packet`}
            />
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="packet-meta">
              <span>{packet.squad}</span>
              <span>{packet.sector}</span>
              <span>{packet.task}</span>
              <span>{formatMeters(packet.escapeM)} escape</span>
              <span>{formatMeters(packet.waterM)} water</span>
            </div>
            <pre className="packet-json">{compactJson}</pre>
            <div className="button-row">
              <button type="button" className="btn btn--ghost" onClick={copyPacket}>
                {copied ? 'Copied ✓' : 'Copy JSON'}
              </button>
              <button type="button" className="btn btn--cyan" onClick={downloadPacket}>
                <Download size={14} aria-hidden="true" style={{ marginRight: 6, verticalAlign: '-2px' }} />
                Download .json
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="empty-state">
          Select a squad and export its offline packet. The packet includes assigned sector,
          escape bearing, A* waypoints, water distance, and tanker handoff point.
        </div>
      )}
    </section>
  );
}

export default function CommandPanel({
  squadCount,
  tankerCount,
  onSquadCountChange,
  onTankerCountChange,
  plan,
  selectedSquadId,
  onSelectSquad,
  smsText,
  onSmsTextChange,
  smsPresets,
  onSelectPreset,
  onTriggerSms,
  smsResult,
  onRunOptimizer,
  packet,
  onExportPacket,
  isOnline,
  backendConnected = false,
  dataMode = 'simulation',
  modelStatus = null,
}) {
  const squads = plan?.squads || [];
  const clearRoutes = squads.filter((s) => s.escapeStatus === 'CLEAR').length;

  return (
    <div className="command-stack">
      <section className="panel panel-pad">
        <div className="section-header">
          <div>
            <h2 className="section-title">Resource Console</h2>
            <div className="section-kicker">
              {dataMode === 'real' ? 'REAL DATA MODE' : 'SIMULATION MODE'} • Mudumalai-04 sector •{' '}
              {modelStatus?.model_status || 'LOCAL MODEL'} / {modelStatus?.validated_on_nilgiris ? 'VALIDATED' : 'NOT VALIDATED'}
            </div>
          </div>
          <span className={`status-pill ${backendConnected ? 'connectivity-pill--online' : 'connectivity-pill--offline'}`}>
            <span className="status-dot" />
            {backendConnected ? 'BACKEND SYNC' : 'LOCAL PLANNING • NO EXTERNAL TILES'}
          </span>
        </div>

        <div className="resource-grid">
          <label className="slider-row">
            <span className="slider-row__head">
              <span>Field units to deploy</span>
              <span className="slider-row__value">{squadCount} selected</span>
            </span>
            <input
              className="unit-count-input"
              type="number"
              min={0}
              step={1}
              value={squadCount}
              onChange={(e) => onSquadCountChange(e.target.value)}
              aria-label="Number of field units to deploy"
            />
          </label>
          <label className="slider-row">
            <span className="slider-row__head">
              <span>Water tankers to deploy</span>
              <span className="slider-row__value">{tankerCount} selected</span>
            </span>
            <input
              className="unit-count-input"
              type="number"
              min={0}
              step={1}
              value={tankerCount}
              onChange={(e) => onTankerCountChange(e.target.value)}
              aria-label="Number of water tankers to deploy"
            />
          </label>
        </div>

        <div className="section-kicker deployment-control-note">
          Simulation only until you deploy. Field-unit counts are open-ended; tankers use available road / safe-exit staging nodes.
        </div>
        <button type="button" className="btn btn--primary btn--block optimizer-btn" onClick={onRunOptimizer}>
          <Cpu size={16} aria-hidden="true" style={{ marginRight: 8, verticalAlign: '-3px' }} />
          Deploy Units to Simulation
        </button>

        <div className="optimizer-kpis">
          <div className="mini-kpi">
            <span>Containment</span>
            <strong>{plan?.containmentPercent ?? 0}%</strong>
          </div>
          <div className="mini-kpi">
            <span>LCES Status</span>
            <strong className={plan?.lcesCompliant ? 'ok-text' : 'danger-text'}>
              {plan?.lcesCompliant ? 'COMPLIANT' : 'REVIEW'}
            </strong>
          </div>
          <div className="mini-kpi">
            <span>Escape Clear</span>
            <strong>{clearRoutes}/{squads.length}</strong>
          </div>
          <div className="mini-kpi">
            <span>Tanker Nodes</span>
            <strong>{plan?.tankers?.length ?? 0}</strong>
          </div>
        </div>
      </section>

      <section className="panel panel-pad">
        <div className="section-header">
          <div>
            <h2 className="section-title">FSI SMS Fire Alert</h2>
            <div className="section-kicker">Paste an FSI alert or select a Nilgiris preset, then trigger the incident</div>
          </div>
          <span className="sector-pill connectivity-pill--online">OFFLINE PARSER</span>
        </div>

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
            onChange={(e) => onSmsTextChange(e.target.value)}
            placeholder="FSI Fire Alert: Lat 11.6114, Lon 76.4752, Mudumalai Grassland Edge"
            spellCheck={false}
            aria-label="Raw FSI SMS text"
          />
        </div>

        <div className="preset-list command-presets">
          {smsPresets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="preset-btn"
              onClick={() => onSelectPreset(preset)}
            >
              <div className="preset-btn__name">{preset.name}</div>
              <div className="preset-btn__meta">{preset.meta}</div>
            </button>
          ))}
        </div>

        <div className="button-row">
          <button type="button" className="btn btn--primary" onClick={onTriggerSms}>
            <Radio size={14} aria-hidden="true" style={{ marginRight: 6, verticalAlign: '-2px' }} />
            Trigger FSI Fire Alert
          </button>
        </div>

        {smsResult ? (
          <div className="sms-fix-line">
            {smsResult.isValid ? (
              <CheckCircle2 size={14} color="#6ee7b7" aria-hidden="true" />
            ) : (
              <TriangleAlert size={14} color="#fcd34d" aria-hidden="true" />
            )}
            <span>
              {smsResult.isValid ? (
                <>Lat {smsResult.rawLat} / Lon {smsResult.rawLon} → Grid ({smsResult.x}, {smsResult.y}) • inside Mudumalai-04</>
              ) : (
                <>Lat {smsResult.rawLat ?? '--'} / Lon {smsResult.rawLon ?? '--'} → rejected ({smsResult.reason === 'OUT_OF_SECTOR' ? 'outside sector' : 'invalid format'}) • no fallback cell</>
              )}
            </span>
          </div>
        ) : (
          <div className="sms-fix-line muted">No FSI fix parsed in this session.</div>
        )}
      </section>

      <section className="panel panel-pad">
        <div className="section-header">
          <div>
            <h2 className="section-title">Tactical Summary</h2>
            <div className="section-kicker">Assigned sector, containment coverage, water distance, escape status</div>
          </div>
          <span className="sector-pill connectivity-pill--online">
            LCES {plan?.lcesCompliant ? 'VERIFIED' : 'REVIEW'}
          </span>
        </div>

        <div className="summary-table-wrap">
          <table className="summary-table">
            <thead>
              <tr>
                <th>Squad</th>
                <th>Assigned Sector</th>
                <th>Task</th>
                <th>Containment</th>
                <th>Water Dist.</th>
                <th>Escape</th>
              </tr>
            </thead>
            <tbody>
              {squads.map((squad) => (
                <tr key={squad.squadId}>
                  <td data-label="Squad"><strong>{squad.squadId}</strong></td>
                  <td data-label="Assigned Sector">{squad.sector}</td>
                  <td data-label="Task">{squad.task}</td>
                  <td data-label="Containment">{squad.containmentPercent}%</td>
                  <td data-label="Water Dist.">{formatMeters(squad.waterDistanceMeters)}</td>
                  <td data-label="Escape">
                    <span className={`status-tag status-tag--${statusTone(squad.escapeStatus)}`}>
                      {squad.escapeStatus}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="tanker-summary">
          <span className="tanker-summary__title">Water Tanker Positioning</span>
          {(plan?.tankers || []).map((tanker) => (
            <span key={tanker.id} className="tanker-chip">
              {tanker.name} • ({tanker.x}, {tanker.y}) • nearest crew {formatMeters(tanker.nearestCrewMeters)}
            </span>
          ))}
        </div>
      </section>

      <PacketPanel
        plan={plan}
        selectedSquadId={selectedSquadId}
        onSelectSquad={onSelectSquad}
        packet={packet}
        onExportPacket={onExportPacket}
      />
    </div>
  );
}

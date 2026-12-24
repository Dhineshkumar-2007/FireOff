import React, { useMemo } from 'react';

function statusTone(status, module) {
  if (!module) return 'danger';
  if (module === 'occurrence') {
    if (status === 'TRAINED_MODEL') return 'ok';
    if (status === 'DEMO_MODEL' || status === 'LOCAL_SCENARIO_HEURISTIC') return 'warn';
    return 'danger';
  }
  if (module === 'active-fire') {
    if (status === 'OK') return 'ok';
    if (status === 'NOT_CONFIGURED' || status === 'ERROR') return 'danger';
    return 'warn';
  }
  if (module === 'simulation') {
    if (status === 'SIMULATION') return 'warn';
    return 'danger';
  }
  if (module === 'risk') {
    if (status && typeof status.risk_score === 'number') {
      if (status.risk_score >= 0.75) return 'ok';
      if (status.risk_score >= 0.5) return 'warn';
    }
    return 'danger';
  }
  if (module === 'resource') {
    if (status && status.optimization_status === 'OPTIMAL') return 'ok';
    return 'warn';
  }
  if (module === 'recommendation') {
    if (status === 'APPROVED' || status === 'EXECUTION_REPORTED') return 'ok';
    return 'warn';
  }
  return 'danger';
}

function formatTime(value) {
  if (!value) return 'Never';
  try {
    return new Date(value).toLocaleString();
  } catch {
    return String(value);
  }
}

function DataBanner({ dataMode, apiState }) {
  const real = dataMode === 'real';
  return (
    <div className={`intel-banner intel-banner--${real ? 'real' : 'sim'}`}>
      <div>
        <strong>{real ? 'REAL DATA MODE' : 'SIMULATION MODE'}</strong>
        <span>
          {real
            ? 'Observed incidents are source detections. Heatmap values are model predictions, never observations.'
            : 'Local scenario fire and resource inputs; supplied weather values are operator scenarios, not live observations.'}
        </span>
      </div>
      <div className="intel-banner__meta">
        <span>{apiState?.source || 'LOCAL_ENGINE'}</span>
        <span>{apiState?.stale ? 'STALE CACHE' : apiState?.connected ? 'BACKEND LINKED' : 'OFFLINE LOCAL'}</span>
        <span>Sync {formatTime(apiState?.lastSync)}</span>
      </div>
    </div>
  );
}

function ForecastSection({ dataMode, modelStatus, predictions, apiState, weather = {}, onWeatherChange }) {
  const localScenario = dataMode === 'simulation';
  const summary = useMemo(() => {
    const values = (predictions || []).map((item) => item.probability || 0);
    const buckets = { LOW: 0, MODERATE: 0, HIGH: 0, CRITICAL: 0 };
    (predictions || []).forEach((item) => {
      if (buckets[item.risk_category] !== undefined) buckets[item.risk_category] += 1;
    });
    return {
      count: values.length,
      max: values.length ? Math.max(...values) : 0,
      mean: values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0,
      buckets,
    };
  }, [predictions]);

  const top = useMemo(
    () =>
      [...(predictions || [])]
        .sort((a, b) => (b.probability || 0) - (a.probability || 0))
        .slice(0, 8),
    [predictions],
  );

  return (
    <>
      <DataBanner dataMode={dataMode} apiState={apiState} />
      <div className="panel panel-pad">
        <div className="section-header">
          <div>
            <h2 className="section-title">Wildfire Occurrence Forecast</h2>
            <div className="section-kicker">
              {localScenario
                ? 'Local ignition-susceptibility score from fuel, SRTM terrain and scenario weather • not a calibrated probability'
                : 'Backend geographic occurrence prediction • separate from observed incidents and fire-spread simulation'}
            </div>
          </div>
          <span className={`status-pill connectivity-pill--${statusTone(modelStatus?.model_status, 'occurrence')}`}>
            <span className="status-dot" />
            {modelStatus?.model_status || 'UNTRAINED_MODEL'}
          </span>
        </div>

        <div className="kpi-grid">
          <div className="ai-kpi"><span>Model version</span><strong style={{ fontSize: '0.82rem' }}>{modelStatus?.model_version || 'none'}</strong></div>
          <div className="ai-kpi"><span>Grid cells scored</span><strong>{summary.count}</strong></div>
          <div className="ai-kpi"><span>{localScenario ? 'Max scenario score' : 'Max probability'}</span><strong>{Math.round(summary.max * 100)}%</strong></div>
          <div className="ai-kpi"><span>{localScenario ? 'Mean scenario score' : 'Mean probability'}</span><strong>{Math.round(summary.mean * 100)}%</strong></div>
        </div>

        <div className="intel-weather-grid">
          {[
            ['temperatureC', 'Temperature (°C)', -50, 70],
            ['relativeHumidity', 'Humidity (%)', 0, 100],
            ['rainfallMm', 'Rainfall (mm)', 0, 1000],
            ['dryDays', 'Dry days', 0, 365],
            ['fuelMoisturePct', 'Fuel moisture (%)', 1, 60],
          ].map(([key, label, min, max]) => (
            <label key={key} className="slider-row">
              <span className="slider-row__head"><span>{label}</span><span className="slider-row__value">optional</span></span>
              <input
                type="number"
                min={min}
                max={max}
                step="any"
                value={weather[key] ?? ''}
                placeholder="not supplied"
                onChange={(event) => onWeatherChange?.((prev) => ({
                  ...prev,
                  [key]: event.target.value === '' ? null : Number(event.target.value),
                }))}
              />
            </label>
          ))}
        </div>

        <div className="section-kicker">
          {localScenario
            ? 'These weather inputs also drive the local Rothermel-form fire-spread scenario; fuel moisture is estimated from weather when omitted.'
            : 'Weather values are operator inputs; fuel moisture feeds the local spread model, and no missing value is presented as a live observation.'}
        </div>

        <div className="ai-fog-alert">
          Data status: <strong>{modelStatus?.data_status || 'NO_CHECKPOINT'}</strong>.{' '}
          {localScenario
            ? 'Heuristic susceptibility score only; fuel parameters are representative assumptions and are not validated on Nilgiris fire history.'
            : modelStatus?.validated_on_nilgiris
              ? 'Validated checkpoint available.'
              : 'Not validated on Nilgiris observations. Do not treat these probabilities as confirmed fire locations.'}
        </div>

        {(modelStatus?.warnings || []).map((warning) => (
          <div key={warning} className="intel-warning">{warning}</div>
        ))}

        <div className="agent-table-wrap" style={{ marginTop: 14 }}>
          <table className="agent-table">
            <thead>
              <tr>
                <th>Cell</th><th>{localScenario ? 'Scenario score' : 'Probability'}</th><th>Category</th><th>Horizon</th><th>Data quality</th>
              </tr>
            </thead>
            <tbody>
              {top.map((item) => (
                <tr key={`${item.cell_id}-${item.model_version}`}>
                  <td>{item.cell_id}</td>
                  <td>{Math.round((item.probability || 0) * 100)}%</td>
                  <td>{item.risk_category}</td>
                  <td>{item.prediction_horizon_days || 7}d</td>
                  <td>{(item.data_quality || []).join(', ') || 'complete'}</td>
                </tr>
              ))}
              {!top.length && (
                <tr><td colSpan="5">No prediction loaded. Connect the local backend or use local simulation mode.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function IncidentSection({ incidents, apiState, dataMode }) {
  return (
    <>
      <DataBanner dataMode={dataMode} apiState={apiState} />
      <div className="panel panel-pad">
        <div className="section-header">
          <div>
            <h2 className="section-title">Active Fire Incidents</h2>
            <div className="section-kicker">
              Observed FSI / VIIRS / MODIS only • ingest these feeds via the backend; confidence is not occurrence probability
            </div>
          </div>
          <span className={`status-pill ${apiState?.stale ? 'connectivity-pill--offline' : 'connectivity-pill--online'}`}>
            <span className="status-dot" />
            {apiState?.stale ? 'STALE OBSERVATIONS' : `${incidents?.length || 0} OBSERVED`}
          </span>
        </div>

        <div className="agent-table-wrap">
          <table className="agent-table">
            <thead>
              <tr>
                <th>Incident</th><th>Source</th><th>Lat / Lon</th><th>Observed</th><th>Confidence</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {(incidents || []).map((item) => (
                <tr key={item.incident_id}>
                  <td className="agent-path">{item.incident_id}</td>
                  <td>{item.source}</td>
                  <td>{Number(item.latitude).toFixed(4)} / {Number(item.longitude).toFixed(4)}</td>
                  <td>{formatTime(item.observed_at)}</td>
                  <td>{item.detection_confidence == null ? 'not supplied' : `${item.detection_confidence}`}</td>
                  <td>{item.status}</td>
                </tr>
              ))}
              {!incidents?.length && (
                <tr><td colSpan="6">No stored observations. Connect the backend and ingest FSI, VIIRS, or MODIS detections to populate this list.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function DecisionSection({ decision, onAnalyze, onApprove, loading, apiState, dataMode }) {
  const recommendation = decision?.recommendations?.[0];
  return (
    <>
      <DataBanner dataMode={dataMode} apiState={apiState} />
      <div className="panel panel-pad">
        <div className="section-header">
          <div>
            <h2 className="section-title">Decision Intelligence</h2>
            <div className="section-kicker">
              Risk → resource → recommendation agents • deterministic maths • human approval required
            </div>
          </div>
          <button type="button" className="btn btn--primary" onClick={onAnalyze} disabled={loading}>
            {loading ? 'Analyzing…' : 'Run Agent Workflow'}
          </button>
        </div>

        {!decision && (
          <div className="empty-state">
            No workflow has been run. Analysis uses only supplied predictions, observations and resources.
          </div>
        )}

        {decision && (
          <>
            <div className="kpi-grid">
              <div className="ai-kpi"><span>Risk score</span><strong>{Math.round(decision.risk_assessment.risk_score * 100)}%</strong><small>{decision.risk_assessment.risk_class}</small></div>
              <div className="ai-kpi"><span>Priority</span><strong>{decision.risk_assessment.priority}</strong><small>0–10</small></div>
              <div className="ai-kpi"><span>Assignments</span><strong>{decision.resource_plan.assignments.length}</strong><small>utilization {Math.round(decision.resource_plan.utilization * 100)}%</small></div>
              <div className="ai-kpi"><span>Approval</span><strong style={{ fontSize: '0.9rem' }}>{decision.approval_status}</strong><small>no auto-execution</small></div>
            </div>

            <div className="intel-recommendation">
              <span>RECOMMENDED ACTION</span>
              <strong>{recommendation?.action}</strong>
              <p>{recommendation?.expected_benefit}</p>
              <div className="ai-feature-row">
                <span className="ai-feature-label">EVIDENCE</span>
                {(recommendation?.evidence || []).map((item, index) => <span key={`evidence-${index}`} className="ai-feature-chip">{item}</span>)}
              </div>
            </div>

            <div className="button-row">
              <button type="button" className="btn btn--cyan" onClick={() => onApprove(true)}>Approve</button>
              <button type="button" className="btn btn--danger-soft" onClick={() => onApprove(false)}>Reject</button>
            </div>

            <div className="agent-table-wrap" style={{ marginTop: 14 }}>
              <table className="agent-table">
                <thead><tr><th>Agent</th><th>Status</th><th>Explanation</th><th>Warnings</th></tr></thead>
                <tbody>
                  {(decision.trace || []).map((trace) => (
                    <tr key={trace.agent}>
                      <td>{trace.agent}</td>
                      <td>{trace.status}</td>
                      <td>{trace.explanation}</td>
                      <td>{trace.warnings.join(', ') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </>
  );
}

function ResourceSection({ plan, apiState, dataMode }) {
  const squads = plan?.squads || [];
  const tankers = plan?.tankers || [];
  const fireline = plan?.fireline || [];

  const clearRoutes = squads.filter((s) => s.escapeStatus === 'CLEAR').length;
  const cautionRoutes = squads.filter((s) => s.escapeStatus === 'CAUTION').length;
  const checkRoutes = squads.filter((s) => s.escapeStatus === 'CHECK').length;
  const breached = squads.filter((s) => s.lcesBreach).length;

  const totalContainmentCells = fireline.length;
  const coveredCells = new Set();
  squads.forEach((s) => {
    (s.containmentCells || []).forEach((p) => coveredCells.add(`${p.x},${p.y}`));
  });
  const coveragePercent = totalContainmentCells
    ? Math.round((coveredCells.size / totalContainmentCells) * 100)
    : 0;

  return (
    <>
      <DataBanner dataMode={dataMode} apiState={apiState} />
      <div className="panel panel-pad">
        <div className="section-header">
          <div>
            <h2 className="section-title">Resource Optimization</h2>
            <div className="section-kicker">
              Deterministic ranger deployment • LCES-compliant assignments • safety-constrained routing
            </div>
          </div>
          <span className={`status-pill ${plan?.lcesCompliant ? 'connectivity-pill--online' : 'connectivity-pill--offline'}`}>
            <span className="status-dot" />
            {plan?.lcesCompliant ? 'LCES COMPLIANT' : 'LCES REVIEW REQUIRED'}
          </span>
        </div>

        <div className="kpi-grid">
          <div className="ai-kpi"><span>Squads Deployed</span><strong>{squads.length}</strong><small>of {plan?.squads?.length ?? 0}</small></div>
          <div className="ai-kpi"><span>Tanker Nodes</span><strong>{tankers.length}</strong><small>road / safe-exit access</small></div>
          <div className="ai-kpi"><span>Containment Coverage</span><strong>{coveragePercent}%</strong><small>{coveredCells.size} of {totalContainmentCells} fireline cells</small></div>
          <div className="ai-kpi"><span>Escape Clear</span><strong>{clearRoutes}/{squads.length}</strong><small>{cautionRoutes} caution • {checkRoutes} check</small></div>
        </div>

        {breached > 0 && (
          <div className="ai-fog-alert" style={{ background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.3)' }}>
            <strong>{breached} squad(s) in LCES breach zone.</strong> Review assignments before approval.
          </div>
        )}

        <div className="agent-table-wrap" style={{ marginTop: 14 }}>
          <table className="agent-table">
            <thead>
              <tr>
                <th>Squad</th><th>Sector</th><th>Task</th><th>Position</th><th>Escape</th><th>Water</th><th>Tanker</th><th>Containment</th>
              </tr>
            </thead>
            <tbody>
              {squads.map((squad) => (
                <tr key={squad.squadId}>
                  <td className="agent-path"><strong>{squad.squadId}</strong></td>
                  <td>{squad.sector}</td>
                  <td>{squad.task}</td>
                  <td>({squad.position.x}, {squad.position.y})</td>
                  <td><span className={`status-tag status-tag--${squad.escapeStatus === 'CLEAR' ? 'ok' : squad.escapeStatus === 'CAUTION' ? 'warn' : 'danger'}`}>{squad.escapeStatus}</span></td>
                  <td>{squad.waterDistanceMeters}m</td>
                  <td>{squad.assignedTanker || '—'}</td>
                  <td>{squad.containmentPercent}%</td>
                </tr>
              ))}
              {squads.length === 0 && (
                <tr><td colSpan="8">No squad assignments. Run the deployment optimizer from the Deployment view.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="agent-table-wrap" style={{ marginTop: 14 }}>
          <table className="agent-table">
            <thead>
              <tr><th>Tanker</th><th>Position</th><th>Nearest Crew</th><th>Cell Type</th></tr>
            </thead>
            <tbody>
              {tankers.map((tanker) => (
                <tr key={tanker.id}>
                  <td className="agent-path">{tanker.name}</td>
                  <td>({tanker.x}, {tanker.y})</td>
                  <td>{tanker.nearestCrewMeters}m</td>
                  <td>{tanker.cell?.fuel || '—'}</td>
                </tr>
              ))}
              {tankers.length === 0 && (
                <tr><td colSpan="4">No tanker nodes assigned.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="agent-table-wrap" style={{ marginTop: 14 }}>
          <table className="agent-table">
            <thead>
              <tr><th>Fireline Cell</th><th>Position</th><th>Anchored</th><th>Manual Cut</th></tr>
            </thead>
            <tbody>
              {fireline.map((cell) => (
                <tr key={`${cell.x},${cell.y}`}>
                  <td className="agent-path">{cell.x},{cell.y}</td>
                  <td>({cell.x}, {cell.y})</td>
                  <td>{cell.anchored ? 'Yes' : 'No'}</td>
                  <td>{cell.manualCut ? 'Yes' : 'No'}</td>
                </tr>
              ))}
              {fireline.length === 0 && (
                <tr><td colSpan="4">No fireline cells generated.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="ai-fog-alert" style={{ marginTop: 14 }}>
          <span>Generated: {plan?.generatedAt ? new Date(plan.generatedAt).toLocaleString() : '—'}</span>
          <span>Run #{plan?.runId ?? '—'}</span>
          <span>Containment: {plan?.containmentPercent ?? 0}%</span>
          <span>Best loss: {plan?.ai?.bestLoss ?? '—'}</span>
        </div>
      </div>
    </>
  );
}

function AIModuleStatus({ dataMode, apiState, modelStatus, incidents, decision, plan }) {
  const real = dataMode === 'real';
  const getStatus = (module) => {
    if (real) {
      // Show real backend status when in real-data mode
      if (module === 'occurrence') {
        if (!modelStatus) return { tone: 'danger', label: 'UNTRAINED' };
        const tone = statusTone(modelStatus.model_status || '', module);
        const label = modelStatus.model_status === 'TRAINED_MODEL' ? 'TRAINED_MODEL' : modelStatus.model_status === 'DEMO_MODEL' ? 'DEMO_MODEL' : 'UNTRAINED_MODEL';
        return { tone, label };
      }
      if (module === 'active-fire') {
        if (!apiState || !apiState.sources) return { tone: 'warn', label: 'NO_INGESTION' };
        return { tone: 'ok', label: 'INGESTION_OK' };
      }
      if (module === 'risk') {
        if (!decision) return { tone: 'warn', label: 'NO_ASSESSMENT' };
        const score = decision.risk_assessment.risk_score;
        const tone = statusTone({ risk_score: score }, module);
        const riskClass = decision.risk_assessment.risk_class;
        const label = `${riskClass} (${score})`;
        return { tone, label };
      }
      if (module === 'resource') {
        if (!plan) return { tone: 'warn', label: 'NO_OPTIMIZATION' };
        const tone = statusTone(null, 'resource');
        const label = plan.optimization_status ? plan.optimization_status : 'UNKNOWN';
        return { tone, label };
      }
      if (module === 'recommendation') {
        if (!decision) return { tone: 'warn', label: 'NO_RECOMMENDATION' };
        const rec = decision.recommendations?.[0];
        const tone = statusTone(rec?.approval_status, module);
        const label = rec ? rec.action : '—';
        return { tone, label };
      }
    } else {
      // Simulation mode — all modules are labelled SIMULATED/DEMO
      if (module === 'occurrence') {
        return { tone: 'warn', label: 'DEMO_MODEL (simulated)' };
      }
      if (module === 'active-fire') {
        return { tone: 'warn', label: 'SIMULATED ingestion' };
      }
      if (module === 'simulation') {
        return { tone: 'warn', label: 'SIMULATION engine active' };
      }
      if (module === 'risk') {
        return { tone: 'warn', label: 'DETERMINISTIC risk (simulated)' };
      }
      if (module === 'resource') {
        return { tone: 'warn', label: 'HEURISTIC optimizer (simulated)' };
      }
      if (module === 'recommendation') {
        return { tone: 'warn', label: 'PENDING approval (simulated)' };
      }
    }
  };

  return (
    <div className="ai-module-status-panel">
      <div className="ai-module-status-header">
        <span>AI Module Status</span>
      </div>
      <div className="ai-module-status-grid">
        {[['occurrence', 'Occurrence'], ['active-fire', 'Active-Fire'], ['simulation', 'Simulation'], ['risk', 'Risk'], ['resource', 'Resource'], ['recommendation', 'Recommendation']].map(([key, label]) => (
          <div key={key} className="ai-module-status-item">
            <span className="ai-module-status-label">{label}</span>
            <span className="ai-module-status-value" style={{ color: getStatus(key).tone === 'ok' ? '#a7f3d0' : getStatus(key).tone === 'warn' ? '#fcd34d' : '#ef4444' }}>
              {getStatus(key).label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function IntelligencePanel(props) {
  const { section = 'forecast' } = props;
  if (section === 'incidents') return <IncidentSection {...props} />;
  if (section === 'decisions') return <DecisionSection {...props} />;
  if (section === 'resources') return <ResourceSection {...props} />;
  return <ForecastSection {...props} />;
}

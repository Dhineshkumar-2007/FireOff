import React, { useMemo } from 'react';
import { Activity, CheckCircle2, Cpu, Radio, TriangleAlert } from 'lucide-react';

import { FIRE_FEATURE_NAMES, FIRE_OUTPUT_NAMES } from '../ai/fireSpreadModel.js';

function round(value, digits = 2) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 10 ** digits) / 10 ** digits : 0;
}

function ConvergenceSparkline({ values = [] }) {
  const points = useMemo(() => {
    if (!values.length) return '';
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    return values
      .map((value, index) => {
        const x = values.length === 1 ? 0 : (index / (values.length - 1)) * 100;
        const y = 34 - ((value - min) / span) * 28;
        return `${round(x, 1)},${round(y, 1)}`;
      })
      .join(' ');
  }, [values]);

  return (
    <div className="convergence-chart">
      <svg viewBox="0 0 100 38" preserveAspectRatio="none" role="img" aria-label="Optimizer loss convergence">
        <defs>
          <linearGradient id="vr-loss-gradient" x1="0" x2="1">
            <stop offset="0%" stopColor="#fbbf24" />
            <stop offset="100%" stopColor="#34d399" />
          </linearGradient>
        </defs>
        <line x1="0" y1="36" x2="100" y2="36" stroke="rgba(148,163,184,0.22)" strokeWidth="0.4" />
        <polyline points={points} fill="none" stroke="url(#vr-loss-gradient)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="convergence-axis">
        <span>GEN 01</span>
        <span>GEN {String(values.length || 0).padStart(2, '0')}</span>
      </div>
    </div>
  );
}

function RiskBar({ risk }) {
  const pct = Math.max(0, Math.min(100, Math.round((Number(risk) || 0) * 100)));
  return (
    <div className="risk-bar" aria-label={`${pct}% entrapment risk`}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

export default function AiExplainabilityPanel({ modelInfo, heatmap, plan, agents, fogMode }) {
  const ai = plan?.ai || {};
  const drones = agents?.drones || [];
  const squadRisks = agents?.squadRisks || [];
  const objectives = ai.objectives || {};

  const heatStats = useMemo(() => {
    let maxBurn = 0;
    let maxEmber = 0;
    let burnCells = 0;
    let emberCells = 0;
    (heatmap?.burn || []).forEach((row, y) => {
      row.forEach((burn, x) => {
        const ember = heatmap?.ember?.[y]?.[x] ?? 0;
        if (burn > maxBurn) maxBurn = burn;
        if (ember > maxEmber) maxEmber = ember;
        if (burn >= 0.5) burnCells += 1;
        if (ember >= 0.3) emberCells += 1;
      });
    });
    return { maxBurn, maxEmber, burnCells, emberCells };
  }, [heatmap]);

  const firstLoss = ai.convergence?.[0] ?? 0;
  const lastLoss = ai.convergence?.[ai.convergence.length - 1] ?? 0;
  const improvement = firstLoss > 0 ? Math.max(0, round(((firstLoss - lastLoss) / firstLoss) * 100, 1)) : 0;

  return (
    <div className="ai-explain-stack">
      <section className="panel panel-pad">
        <div className="section-header">
          <div>
            <h2 className="section-title">AI Explainability & Model Confidence</h2>
            <div className="section-kicker">
              All four pillars run locally: TensorFlow.js inference, physics digital twin, MARL agents, NSGA-II optimizer
            </div>
          </div>
          <span className="sector-pill connectivity-pill--offline">ON-DEVICE • ZERO API</span>
        </div>

        <div className="ai-kpi-grid">
          <div className="ai-kpi">
            <span>Model Confidence</span>
            <strong>{Math.round((modelInfo?.confidence ?? heatmap?.confidence ?? 0) * 100)}%</strong>
            <small>{modelInfo?.loaded ? 'Local trained weights' : 'Deterministic fallback weights'}</small>
          </div>
          <div className="ai-kpi">
            <span>Batched Inference</span>
            <strong>{round(modelInfo?.inferenceMs ?? heatmap?.inferenceMs ?? 0, 1)} ms</strong>
            <small>1,600 cells in one tensor pass</small>
          </div>
          <div className="ai-kpi">
            <span>Hectares Saved</span>
            <strong className="ok-text">{ai.hectaresSaved ?? 0} ha</strong>
            <small>Genetic containment estimate</small>
          </div>
          <div className="ai-kpi">
            <span>Loss Improvement</span>
            <strong className="ok-text">{improvement}%</strong>
            <small>Gen 01 → Gen {ai.generations ?? 40}</small>
          </div>
        </div>

        <div className="ai-feature-row">
          <span className="ai-feature-label">INPUTS</span>
          {FIRE_FEATURE_NAMES.map((feature) => (
            <span key={feature} className="ai-feature-chip">{feature}</span>
          ))}
          <span className="ai-feature-label">OUTPUTS</span>
          {FIRE_OUTPUT_NAMES.map((output) => (
            <span key={output} className="ai-feature-chip ai-feature-chip--output">{output}</span>
          ))}
        </div>

        <div className="ai-two-col">
          <div className="ai-subpanel">
            <div className="ai-subpanel__title"><Cpu size={15} aria-hidden="true" /> Predictive AI + Digital Twin</div>
            <div className="diag-list">
              <div className="diag-row">
                <span className="diag-row__label">Weight source</span>
                <span className="diag-row__value">{modelInfo?.source || heatmap?.source || 'seed'}</span>
              </div>
              <div className="diag-row">
                <span className="diag-row__label">Network</span>
                <span className="diag-row__value">8 → {modelInfo?.hiddenUnits || 12} → 2 • ReLU / Sigmoid</span>
              </div>
              <div className="diag-row">
                <span className="diag-row__label">Peak burn / ember</span>
                <span className="diag-row__value">
                  {round(heatStats.maxBurn)} / {round(heatStats.maxEmber)}
                </span>
              </div>
              <div className="diag-row">
                <span className="diag-row__label">AI heat cells</span>
                <span className="diag-row__value">{heatStats.burnCells} burn • {heatStats.emberCells} ember</span>
              </div>
              <div className="diag-row">
                <span className="diag-row__label">Model artifacts</span>
                <span className="diag-row__value">Local JSON + embedded seed fallback</span>
              </div>
            </div>
          </div>

          <div className="ai-subpanel">
            <div className="ai-subpanel__title"><Activity size={15} aria-hidden="true" /> NSGA-II Loss Convergence</div>
            <ConvergenceSparkline values={ai.convergence || []} />
            <div className="ai-objective-grid">
              <Objective label="Ecological value burned" value={objectives.ecologicalValueBurned} weight="×2.0" />
              <Objective label="Fireline cut effort" value={objectives.firelineCutEffort} weight="×1.0" />
              <Objective label="Crew slope risk" value={objectives.crewSlopeRisk} weight="×5.0" />
              <Objective label="Water supply distance" value={objectives.waterSupplyDistance} weight="×0.8" />
            </div>
            <div className="ai-loss-line">
              BEST LOSS <strong>{ai.bestLoss ?? 0}</strong> • PARETO FRONT {ai.paretoFrontSize ?? 0} • {ai.populationSize ?? 18} GENOMES
            </div>
          </div>
        </div>
      </section>

      <section className="panel panel-pad">
        <div className="section-header">
          <div>
            <h2 className="section-title">Autonomous Agent Telemetry</h2>
            <div className="section-kicker">
              MARL drones trade information gain against wind and battery; safety agent forecasts 15 minutes ahead
            </div>
          </div>
          <span className="sector-pill connectivity-pill--online">
            {agents?.summary?.activeDrones ?? 0} DRONES ACTIVE
          </span>
        </div>

        <div className="agent-kpi-row">
          <span>Avg information gain <strong>{agents?.summary?.avgInfoGain ?? 0}</strong></span>
          <span>Avg battery <strong>{agents?.summary?.avgBattery ?? 0}%</strong></span>
          <span>Forecast horizon <strong>{agents?.summary?.forecastMinutes ?? 15} min</strong></span>
          <span>Trapped squads <strong className={(agents?.summary?.trappedSquads ?? 0) > 0 ? 'danger-text' : 'ok-text'}>{agents?.summary?.trappedSquads ?? 0}</strong></span>
        </div>

        <div className="agent-table-wrap">
          <table className="agent-table">
            <thead>
              <tr>
                <th>Drone</th><th>Status</th><th>Info Gain</th><th>Battery</th><th>Samples</th><th>Path</th>
              </tr>
            </thead>
            <tbody>
              {drones.map((drone) => (
                <tr key={drone.id}>
                  <td><strong>{drone.callsign}</strong></td>
                  <td>{drone.status}</td>
                  <td>{drone.infoGain}</td>
                  <td>{drone.battery}%</td>
                  <td>{drone.samples}</td>
                  <td className="agent-path">
                    {drone.path.slice(-5).map(([x, y]) => `(${x},${y})`).join(' → ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="squad-risk-grid">
          {squadRisks.map((risk) => (
            <div key={risk.squadId} className={`squad-risk-card squad-risk-card--${risk.level.toLowerCase()}`}>
              <div className="squad-risk-card__head">
                <strong>{risk.squadId}</strong>
                <span>{risk.level}</span>
              </div>
              <div className="squad-risk-card__sector">{risk.sector} • {risk.horizonMinutes} min forecast</div>
              <RiskBar risk={risk.risk} />
              <div className="squad-risk-card__reason">{risk.reason}</div>
              <div className="squad-risk-card__advice">{risk.advice}</div>
            </div>
          ))}
        </div>

        {fogMode && (
          <div className="ai-fog-alert">
            <TriangleAlert size={16} aria-hidden="true" />
            <span>
              HOUR 12 TWIST ACTIVE — dense fog reduces visual range below 20m and comms are blacked out.
              Drone information gain is weighted toward fog sectors; squads use preloaded A* packets only.
            </span>
          </div>
        )}
      </section>
    </div>
  );
}

function Objective({ label, value, weight }) {
  return (
    <div className="ai-objective">
      <span>{label} <small>{weight}</small></span>
      <strong>{value ?? 0}</strong>
    </div>
  );
}

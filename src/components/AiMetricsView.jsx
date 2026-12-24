import React, { useMemo } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  Radio,
  Shield,
  TriangleAlert,
  Users,
} from 'lucide-react';

function round(value, digits = 2) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function passBadge(pass) {
  return pass ? 'PASS' : 'CHECK';
}

function DualConvergenceChart({ series = [] }) {
  const points = useMemo(() => {
    if (!series.length) return { eco: '', risk: '', maxEco: 1, maxRisk: 1 };
    const ecoValues = series.map((s) => Number(s.hectaresSaved) || 0);
    const riskValues = series.map((s) => Number(s.crewSlopeRisk) || 0);
    const maxEco = Math.max(1, ...ecoValues);
    const maxRisk = Math.max(0.5, ...riskValues);
    const toPath = (values, max) =>
      values
        .map((value, index) => {
          const x = values.length === 1 ? 0 : (index / (values.length - 1)) * 100;
          const y = 42 - Math.max(0, Math.min(1, value / max)) * 36;
          return `${round(x, 2)},${round(y, 2)}`;
        })
        .join(' ');
    return {
      eco: toPath(ecoValues, maxEco),
      risk: toPath(riskValues, maxRisk),
      maxEco,
      maxRisk,
    };
  }, [series]);

  return (
    <div className="metrics-chart">
      <div className="metrics-chart__head">
        <div>
          <strong>NSGA-II Convergence</strong>
          <small>Ecological Value Saved (ha) vs Crew Slope Risk</small>
        </div>
        <div className="metrics-chart__legend">
          <span><i style={{ background: '#34d399' }} /> Hectares saved</span>
          <span><i style={{ background: '#fbbf24' }} /> Crew slope risk</span>
        </div>
      </div>
      <svg viewBox="0 0 100 46" preserveAspectRatio="none" role="img" aria-label="Genetic optimizer convergence curve">
        {[6, 16, 26, 36, 42].map((y) => (
          <line key={`convergence-line-${y}`} x1="0" y1={y} x2="100" y2={y} stroke="rgba(148,163,184,0.16)" strokeWidth="0.35" />
        ))}
        {points.eco && (
          <polyline
            points={points.eco}
            fill="none"
            stroke="#34d399"
            strokeWidth="1.8"
            vectorEffect="non-scaling-stroke"
          />
        )}
        {points.risk && (
          <polyline
            points={points.risk}
            fill="none"
            stroke="#fbbf24"
            strokeWidth="1.8"
            strokeDasharray="4 3"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      <div className="metrics-chart__axis">
        <span>GEN 01</span>
        <span>
          MAX SAVED ≈ {round(points.maxEco, 1)} ha • RISK AXIS {round(points.maxRisk, 1)}
        </span>
        <span>GEN {series.length || 0}</span>
      </div>
    </div>
  );
}

function VerificationRow({ label, detail, pass }) {
  return (
    <div className={`metrics-check ${pass ? 'metrics-check--pass' : 'metrics-check--fail'}`}>
      {pass ? <CheckCircle2 size={15} aria-hidden="true" /> : <TriangleAlert size={15} aria-hidden="true" />}
      <div>
        <strong>{label}</strong>
        <small>{detail}</small>
      </div>
      <span>{passBadge(pass)}</span>
    </div>
  );
}

export default function AiMetricsView({
  tick,
  modelInfo,
  plan,
  agents,
  fogMode = false,
  dataMode = 'simulation',
  offlineSyncStatus = null,
}) {
  const stepA = tick?.stepA || {};
  const stepB = tick?.stepB || {};
  const stepC = tick?.stepC || {};
  const stepD = tick?.stepD || {};
  const ai = plan?.ai || {};
  const constraints = plan?.constraints || {};
  const uncertainty = agents?.uncertainty || {};
  const drones = agents?.drones || [];
  const series = ai.series || [];
  const objectives = ai.objectives || {};
  const modelSource = modelInfo?.source || stepA.source || 'deterministic-fallback';

  const lcesRows = [
    {
      label: 'Fireline trap exclusion',
      detail: `${plan?.fireline?.length ?? 0} fireline cells • isTrap forbidden`,
      pass: constraints.firelineTrapExclusions ?? false,
    },
    {
      label: 'Fireline slope constraint',
      detail: `Max planned slope ${constraints.firelineSlopeLimit?.maxSlopeDeg ?? 0}° ≤ 22° limit`,
      pass: constraints.firelineSlopeLimit?.pass ?? false,
    },
    {
      label: 'Natural barrier anchoring',
      detail: `${constraints.naturalBarrierAnchoring?.anchoredCells ?? plan?.barrierAnchoredCells ?? 0}/${constraints.naturalBarrierAnchoring?.totalCells ?? plan?.fireline?.length ?? 0} cells anchored to streams / damp shola`,
      pass: (constraints.naturalBarrierAnchoring?.anchoredCells ?? plan?.barrierAnchoredCells ?? 0) > 0,
    },
    {
      label: 'No cuts on water / exit itself',
      detail: 'Containment firelines respect water and road-exit cells',
      pass: constraints.firelineNoWaterOrExitCut ?? false,
    },
    {
      label: 'Tanker road-node placement',
      detail: `${plan?.tankers?.length ?? 0} mobile tankers • safe-exit / road access only`,
      pass: constraints.tankerRoadNodesOnly ?? false,
    },
    {
      label: 'Collision-free squad sectors',
      detail: `Unique sectors ${constraints.squadUniqueSectors ? 'verified' : 'pending'} • min separation ${constraints.squadMinSeparationCells ?? 0} cells`,
      pass: Boolean(constraints.squadUniqueSectors && constraints.squadCollisionFree),
    },
    {
      label: 'Independent A* escape routes',
      detail: `${plan?.squads?.length ?? 0} squads • spatio-temporal A* targets ${(constraints.escapeTargets || []).join(', ') || 'pending'}`,
      pass: constraints.escapeRoutesVerified ?? false,
    },
  ];

  return (
    <section className="view-enter metrics-view" aria-label="AI and Optimization Metrics">
      <div className="panel panel-pad">
        <div className="section-header">
          <div>
            <h2 className="section-title">AI &amp; Optimization Metrics — Explainability Dashboard</h2>
            <div className="section-kicker">
              Closed-loop telemetry from local TensorFlow.js inference, MARL recon feedback, NSGA-II
              optimization, and deterministic LCES constraints
            </div>
          </div>
          <div className="metrics-badges">
            <span className="sector-pill connectivity-pill--offline">
              {dataMode === 'real' ? 'PREDICTED + OBSERVED' : 'SIMULATED DIGITAL TWIN'}
            </span>
            <span className="sector-pill connectivity-pill--online">ON-DEVICE • ZERO API</span>
          </div>
        </div>

        <div className="metrics-kpi-grid">
          <div className="metrics-kpi">
            <span><Cpu size={12} aria-hidden="true" /> NN Inference Latency</span>
            <strong>{round(stepA.inferenceMs ?? modelInfo?.inferenceMs ?? 0, 2)} ms</strong>
            <small>
              Batched {stepA.cells ?? 1600}-cell tensor pass • {stepA.outputs?.join(' / ') || 'burnProbability / emberSpotProbability'}
            </small>
          </div>
          <div className="metrics-kpi">
            <span><Radio size={12} aria-hidden="true" /> Drone Uncertainty Reduction</span>
            <strong className="ok-text">{round(uncertainty.reductionPercent ?? stepB.uncertaintyReductionPercent ?? 0, 2)}%</strong>
            <small>
              {(uncertainty.before ?? stepB.uncertaintyBefore ?? 0).toFixed?.(4) ?? uncertainty.before} →{' '}
              {(uncertainty.after ?? stepB.uncertaintyAfter ?? 0).toFixed?.(4) ?? uncertainty.after} mean uncertainty • {stepB.scans ?? 0} thermal scans
            </small>
          </div>
          <div className="metrics-kpi">
            <span><Activity size={12} aria-hidden="true" /> Optimizer Best Loss</span>
            <strong>{round(ai.bestLoss ?? stepC.bestLoss ?? 0, 2)}</strong>
            <small>
              {ai.generations ?? 40} generations • Pareto front {ai.paretoFrontSize ?? 0} • {ai.populationSize ?? 18} genomes
            </small>
          </div>
          <div className="metrics-kpi">
            <span><Shield size={12} aria-hidden="true" /> LCES Compliance</span>
            <strong className={plan?.lcesCompliant ? 'ok-text' : 'warn-text'}>
              {plan?.lcesCompliant ? 'VERIFIED' : 'REVIEW'}
            </strong>
            <small>
              {plan?.containmentPercent ?? 0}% containment • {plan?.barrierAnchoredCells ?? 0}/{plan?.fireline?.length ?? 0} barrier anchored
            </small>
          </div>
        </div>

        <div className="metrics-grid">
          <div className="metrics-card">
            <div className="metrics-card__title">
              <Cpu size={15} aria-hidden="true" /> Neural Fire Spread Model
            </div>
            <div className="diag-list">
              <div className="diag-row"><span className="diag-row__label">Weight source</span><span className="diag-row__value">{modelSource}</span></div>
              <div className="diag-row"><span className="diag-row__label">Model status</span><span className="diag-row__value">{modelInfo?.loaded ? 'LOCAL_TRAINED_WEIGHTS' : 'DETERMINISTIC_SEED_WEIGHTS'}</span></div>
              <div className="diag-row"><span className="diag-row__label">Network shape</span><span className="diag-row__value">8 → {modelInfo?.hiddenUnits ?? 12} → 2 (ReLU / Sigmoid)</span></div>
              <div className="diag-row"><span className="diag-row__label">Architecture</span><span className="diag-row__value">TF.js batched MLP • zero network calls</span></div>
              <div className="diag-row"><span className="diag-row__label">Current inference</span><span className="diag-row__value">{round(stepA.inferenceMs, 2)} ms</span></div>
              <div className="diag-row"><span className="diag-row__label">60-min horizon inference</span><span className="diag-row__value">{round(stepA.predictedInferenceMs, 2)} ms</span></div>
              <div className="diag-row"><span className="diag-row__label">Model confidence</span><span className="diag-row__value">{Math.round((stepA.confidence ?? modelInfo?.confidence ?? 0) * 100)}% (seed prior, not validated accuracy)</span></div>
              <div className="diag-row"><span className="diag-row__label">Fog / blackout</span><span className="diag-row__value">{fogMode ? 'ON • uncertainty grid inflated' : 'OFF • residual smoke haze'} ({stepA.fogCells ?? 0} fog cells)</span></div>
            </div>
            <div className="metrics-note">
              Labels: <strong>SIMULATED</strong> digital twin output; <strong>PREDICTED</strong> burn/ember
              probabilities from local weights. No fake accuracy or live satellite claims.
            </div>
          </div>

          <div className="metrics-card">
            <div className="metrics-card__title">
              <Radio size={15} aria-hidden="true" /> MARL Drone Recon &amp; Feedback
            </div>
            <div className="metrics-reduction-row">
              <div>
                <span>Uncertainty before</span>
                <strong>{round(uncertainty.before ?? 0, 4)}</strong>
              </div>
              <div className="metrics-arrow">→</div>
              <div>
                <span>After recon + assimilation</span>
                <strong className="ok-text">{round(uncertainty.after ?? 0, 4)}</strong>
              </div>
              <div>
                <span>Drone scan cut</span>
                <strong>{round(uncertainty.droneScanReductionPercent ?? 0, 2)}%</strong>
              </div>
              <div>
                <span>Model feedback cut</span>
                <strong>{round(uncertainty.calibrationReductionPercent ?? 0, 2)}%</strong>
              </div>
            </div>
            <div className="metrics-bar">
              <span style={{ width: `${Math.min(100, Math.max(0, Number(uncertainty.reductionPercent) || 0))}%` }} />
            </div>
            <div className="agent-table-wrap" style={{ marginTop: 10 }}>
              <table className="agent-table">
                <thead>
                  <tr>
                    <th>Drone</th>
                    <th>Status</th>
                    <th>Battery</th>
                    <th>Scans</th>
                    <th>Avg Gain</th>
                    <th>Policy target</th>
                  </tr>
                </thead>
                <tbody>
                  {drones.map((drone) => (
                    <tr key={drone.id}>
                      <td><strong>{drone.callsign}</strong></td>
                      <td>{drone.status}</td>
                      <td>{drone.battery}%</td>
                      <td>{drone.scans}</td>
                      <td>{drone.infoGain}</td>
                      <td className="agent-path">uncertainty × emberSpotProbability</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="metrics-note">
              <strong>SIMULATED_THERMAL_RECON</strong>: scanned cells collapse uncertainty to 0 and their
              thermal readings are assimilated into the predicted perimeter (current feedback −
              {round(uncertainty.calibrationReductionPercent ?? 0, 2)}%, predicted horizon −
              {round(uncertainty.predictedCalibrationReductionPercent ?? 0, 2)}%).
            </div>
          </div>

          <div className="metrics-card metrics-card--wide">
            <div className="metrics-card__title">
              <Activity size={15} aria-hidden="true" /> NSGA-II Genetic Optimizer
            </div>
            <DualConvergenceChart series={series} />
            <div className="metrics-objective-grid">
              <div><span>Ecological value burned</span><strong>{round(objectives.ecologicalValueBurned ?? 0, 2)}</strong></div>
              <div><span>Fireline cut effort</span><strong>{round(objectives.firelineCutEffort ?? 0, 2)}</strong></div>
              <div><span>Crew slope risk</span><strong>{round(objectives.crewSlopeRisk ?? 0, 2)}</strong></div>
              <div><span>Water supply distance</span><strong>{round(objectives.waterSupplyDistance ?? 0, 2)}</strong></div>
              <div><span>Hectares saved</span><strong className="ok-text">{ai.hectaresSaved ?? 0} ha</strong></div>
              <div><span>Calibrated predictions</span><strong>{ai.calibratedHeatmap ? 'CONSUMED' : 'RAW'}</strong></div>
            </div>
            <div className="metrics-note">
              Consumes thermal-recalibrated burn/ember predictions + uncertainty grid; penalizes high
              uncertainty, anchors firelines to streams/damp shola, and routes squads with spatio-temporal A*.
            </div>
          </div>

          <div className="metrics-card metrics-card--wide">
            <div className="metrics-card__title">
              <Shield size={15} aria-hidden="true" /> LCES Safety Compliance Verification
              <span className={`metrics-verdict ${plan?.lcesCompliant ? 'metrics-verdict--pass' : 'metrics-verdict--fail'}`}>
                {plan?.lcesCompliant ? 'ALL CONSTRAINTS VERIFIED' : 'CONSTRAINT REVIEW REQUIRED'}
              </span>
            </div>
            <div className="metrics-checks-grid">
              {lcesRows.map((row) => (
                <VerificationRow key={row.label} {...row} />
              ))}
            </div>
            <div className="metrics-note">
              Deterministic verification of NSGA-II output: no trap cells (isTrap), no slope &gt; 22°,
              barrier anchoring, road-node tanker access, unique squad sectors, and preloaded A*
              escape routes for Airplane Mode.
            </div>
          </div>

          <div className="metrics-card metrics-card--wide">
            <div className="metrics-card__title">
              <Users size={15} aria-hidden="true" /> Closed-Loop Tick &amp; Offline Edge Sync (Step D)
            </div>
            <div className="metrics-objective-grid">
              <div><span>Ticket schema</span><strong>{tick?.schema || 'vr-edge-closed-loop-tick-v1'}</strong></div>
              <div><span>Tick duration</span><strong>{round(tick?.durationMs ?? 0, 1)} ms</strong></div>
              <div><span>Offline packet</span><strong>{stepD.packetBytes ?? tick?.metrics?.offlinePacketBytes ?? 0} bytes</strong></div>
              <div><span>Squad packets</span><strong>{stepD.squadPackets ?? 0}</strong></div>
              <div><span>Active LCES alerts</span><strong>{stepD.alerts ?? 0}</strong></div>
              <div><span>Cache status</span><strong>{offlineSyncStatus?.ready ? `CACHED (${offlineSyncStatus.source})` : 'PENDING'}</strong></div>
            </div>
            <div className="metrics-note">
              Each squad mission includes assigned containment coordinates, nearest tanker distance,
              A* escape waypoints, and active LCES trap alerts. Persisted to Cache Storage
              <code> {stepD.cacheName || 'vr-offline-state-v1'} </code> (Workbox origin) + localStorage
              for Airplane Mode.
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

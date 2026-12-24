import React, { useEffect, useState } from 'react';
import { Grid } from './Mission01View.jsx';

const STATE = ['#1d3b22', '#ff3b1f', '#6b3a1f', '#3aa0ff'];
const FIELDS = [
  ['wind_factor', 'Wind speed ×', 0, 3, 0.1],
  ['wind_shift_deg', 'Wind turn °', -180, 180, 15],
  ['moisture_factor', 'Fuel moisture ×', 0.3, 2, 0.1],
  ['reserve', 'Units held back', 0, 5, 1],
];

async function post(path, body) {
  const r = await fetch(`/api/v1/mission01/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof json.detail === 'string' ? json.detail : 'Backend not reachable');
  return json;
}

export default function Mission01Scenario({ rock }) {
  const [input, setInput] = useState({ scenario: 'CAL01', engine: 'data_driven', ignition: 2015, wind_factor: 1, wind_shift_deg: 0, moisture_factor: 1, reserve: 0 });
  const [run, setRun] = useState(null);
  const [plan, setPlan] = useState(null);
  const [officer, setOfficer] = useState('');
  const [step, setStep] = useState(71);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sweep, setSweep] = useState(null);

  useEffect(() => {
    fetch('/mission01_sweep.json').then((r) => (r.ok ? r.json() : null)).then(setSweep).catch(() => {});
  }, []);

  const call = async (fn) => {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(e.message); }
    setBusy(false);
  };
  const set = (key, value) => setInput((v) => ({ ...v, [key]: value }));

  return (
    <section>
      <h3>What-if scenario (needs the local backend)</h3>
      <label>Weather <select value={input.scenario} onChange={(e) => set('scenario', e.target.value)}>{['CAL01', 'BLIND01', 'BLIND02'].map((k) => <option key={k}>{k}</option>)}</select></label>{' '}
      <label>Fire model <select value={input.engine} onChange={(e) => set('engine', e.target.value)}><option value="data_driven">Data-driven</option><option value="rothermel">Rothermel</option></select></label>{' '}
      <label>Ignition row <input type="number" min="0" max="63" value={Math.floor(input.ignition / 64)} onChange={(e) => set('ignition', Number(e.target.value) * 64 + (input.ignition % 64))} /></label>{' '}
      <label>column <input type="number" min="0" max="63" value={input.ignition % 64} onChange={(e) => set('ignition', Math.floor(input.ignition / 64) * 64 + Number(e.target.value))} /></label>
      <div>
        {FIELDS.map(([key, label, min, max, inc]) => (
          <label key={key} style={{ marginRight: 12 }}>{label} <input type="number" min={min} max={max} step={inc} value={input[key]} onChange={(e) => set(key, Number(e.target.value))} /></label>
        ))}
      </div>
      <button type="button" className="btn" disabled={busy} onClick={() => call(async () => { setRun(await post('scenario', input)); setStep(71); })}>{busy ? 'Running…' : 'Run comparison'}</button>
      {error && <p role="alert">{error}</p>}
      {run && (
        <>
          <p>Run {run.id} · t = {(step + 1) * 10} min <input type="range" min="0" max={run.frames.baseline.length - 1} value={step} aria-label="Scenario time" onChange={(e) => setStep(Number(e.target.value))} /></p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            {['baseline', 'optimized'].map((k) => (
              <Grid key={k} label={`${k}: ${run.results[k].burned_ha} ha, ${run.results[k].travel_km.toFixed(1)} km`} units={run.frames[k][step].u}
                color={(i) => (rock[i] ? '#777' : STATE[Number(run.frames[k][step].s[i])])} />
            ))}
          </div>
        </>
      )}

      <h3>Agent recommendation (officer approval required)</h3>
      <button type="button" className="btn" disabled={busy} onClick={() => call(async () => setPlan(await post('plan', { scenario: input.scenario, step: 18, reserve: input.reserve })))}>Recommend dispatch at 3 h</button>
      {plan && (
        <>
          <p>Status: <strong>{plan.status}</strong> · urgency {plan.risk.urgency} · about {plan.risk.expected_new_ha_60min} new ha expected in 60 min · priority sector {plan.risk.priority_sector || 'none'}. {plan.risk.uncertainty}</p>
          <ul>{plan.assignments.map((a) => <li key={a.unit}>{a.unit} to {a.cell}, {a.eta_min} min, {a.why}</li>)}</ul>
          {plan.status === 'PENDING_HUMAN_APPROVAL' && (
            <p>
              <input placeholder="Officer name" value={officer} onChange={(e) => setOfficer(e.target.value)} />{' '}
              {['APPROVED', 'REJECTED'].map((d) => (
                <button key={d} type="button" className="btn" disabled={busy || !officer} onClick={() => call(async () => setPlan(await post(`plan/${plan.id}/decision`, { decision: d, officer })))}>{d === 'APPROVED' ? 'Approve' : 'Reject'}</button>
              ))}
            </p>
          )}
        </>
      )}

      {sweep && (
        <>
          <h3>Stress test: where the optimized strategy wins and loses</h3>
          <table>
            <thead><tr><th>Case</th><th>Baseline ha</th><th>Optimized ha</th><th>Less area</th></tr></thead>
            <tbody>{sweep.cases.map((c) => <tr key={c.case}><td>{c.case}</td><td>{c.baseline_ha.toFixed(0)}</td><td>{c.optimized_ha.toFixed(0)}</td><td>{c.area_reduction_pct.toFixed(0)}%</td></tr>)}</tbody>
          </table>
          <Grid label="Vulnerability: share of random ignitions that burned each cell within 3 h" color={(i) => (rock[i] ? '#777' : `rgb(${40 + Math.min(215, sweep.vulnerability[i] * 2000)},55,40)`)} />
        </>
      )}
    </section>
  );
}

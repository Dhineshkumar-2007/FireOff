import React, { useEffect, useRef, useState } from 'react';
import Mission01Scenario from './Mission01Scenario.jsx';

// Draws results produced by the Python pipeline; no fire logic runs in the browser.
const STATE = ['#1d3b22', '#ff3b1f', '#6b3a1f', '#3aa0ff'];

export function Grid({ label, color, units = [] }) {
  const ref = useRef(null);
  useEffect(() => {
    const g = ref.current.getContext('2d');
    const at = (i) => [(i % 64) * 8, (63 - Math.floor(i / 64)) * 8];
    for (let i = 0; i < 4096; i += 1) {
      g.fillStyle = color(i);
      g.fillRect(...at(i), 8, 8);
    }
    g.fillStyle = '#fff';
    units.forEach((u) => {
      const [x, y] = at(u);
      g.beginPath();
      g.arc(x + 4, y + 4, 5, 0, 7);
      g.fill();
    });
  });
  return (
    <figure style={{ margin: 0, flex: '1 1 300px', maxWidth: 512 }}>
      <figcaption>{label}</figcaption>
      <canvas ref={ref} width={512} height={512} aria-label={label} style={{ width: '100%' }} />
    </figure>
  );
}

export default function Mission01View() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [scenario, setScenario] = useState('BLIND01');
  const [step, setStep] = useState(30);
  const [playing, setPlaying] = useState(false);
  const [checkpoint, setCheckpoint] = useState('BLIND01 @ step 18');
  const [layer, setLayer] = useState('burn');

  useEffect(() => {
    fetch('/mission01.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
      .then(setData)
      .catch(() => setError('No results found. Run: python -m blackout.run'));
  }, []);

  useEffect(() => {
    if (!playing) return undefined;
    const id = window.setInterval(() => setStep((s) => (s + 1) % 72), 150);
    return () => window.clearInterval(id);
  }, [playing]);

  if (error) return <div className="panel panel-pad">{error}</div>;
  if (!data) return <div className="panel panel-pad">Loading Mission 01 results…</div>;

  const result = data.eval[scenario];
  const probs = data.forecasts[checkpoint][layer];
  return (
    <div className="panel panel-pad" style={{ overflow: 'auto' }}>
      <h2>Mission 01: 64×64 containment replay</h2>
      <select value={scenario} onChange={(e) => setScenario(e.target.value)} aria-label="Scenario">
        {Object.keys(data.replays).map((k) => <option key={k}>{k}</option>)}
      </select>{' '}
      <button type="button" className="btn" onClick={() => setPlaying((p) => !p)}>{playing ? 'Pause' : 'Play'}</button>{' '}
      <input type="range" min="0" max="71" value={step} aria-label="Time" onChange={(e) => setStep(Number(e.target.value))} />{' '}
      t = {(step + 1) * 10} min
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        {[['baseline', 'Baseline (nearest unit)'], ['optimized', 'Optimized (downwind line)']].map(([key, label]) => {
          const frame = data.replays[scenario][key][step];
          return <Grid key={key} label={label} units={frame.u} color={(i) => (data.rock[i] ? '#777' : STATE[Number(frame.s[i])])} />;
        })}
      </div>
      <p>Red burning · brown burned · blue firebreak · grey rock · white units. One simulated run; the table is the mean of all paired runs.</p>
      <table>
        <thead><tr><th>Strategy</th><th>Burned ha</th><th>Travel km</th><th>Contained runs</th></tr></thead>
        <tbody>
          {['no_action', 'baseline', 'optimized'].map((k) => (
            <tr key={k}>
              <td>{k}</td>
              <td>{result[k].burned_ha_mean.toFixed(0)}</td>
              <td>{result[k].travel_km_mean.toFixed(1)}</td>
              <td>{result[k].contained_runs}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Forecast at blind checkpoints</h3>
      <select value={checkpoint} onChange={(e) => setCheckpoint(e.target.value)} aria-label="Checkpoint">
        {Object.keys(data.forecasts).map((k) => <option key={k}>{k}</option>)}
      </select>{' '}
      <select value={layer} onChange={(e) => setLayer(e.target.value)} aria-label="Layer">
        <option value="burn">P(burning now)</option>
        <option value="next">P(newly affected in 60 min)</option>
      </select>
      <Grid label="Probability (brighter = higher)" color={(i) => (data.rock[i] ? '#777' : `rgb(${30 + probs[i] * 2.2},${50 + probs[i] * 0.8},40)`)} />
      <Mission01Scenario rock={data.rock} />
    </div>
  );
}


import React, { useEffect, useState } from 'react';
import { fireOffApi } from '../services/fireOffApi.js';

const initialWeather = {
  temperature_c: 22,
  temperature_max_c: 29,
  relative_humidity: 45,
  rainfall_mm: 0,
  wind_speed_kmh: 12,
  month: 3,
  day_of_year: 75,
};

const fields = [
  { key: 'temperature_c', label: 'Current Temperature (°C)', min: -50, max: 60 },
  { key: 'temperature_max_c', label: 'Maximum Temperature (°C)', min: -50, max: 60 },
  { key: 'relative_humidity', label: 'Relative Humidity (%)', min: 0, max: 100 },
  { key: 'rainfall_mm', label: 'Rainfall (mm)', min: 0, max: 1000 },
  { key: 'wind_speed_kmh', label: 'Wind Speed (km/h)', min: 0, max: 300 },
  { key: 'month', label: 'Month (1–12)', min: 1, max: 12 },
  { key: 'day_of_year', label: 'Day of Year (1–366)', min: 1, max: 366 },
];

export default function ViirsDetection() {
  const [weather, setWeather] = useState(initialWeather);
  const [status, setStatus] = useState(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;

    async function checkModel() {
      try {
        const response = await fireOffApi.viirsStatus();

        if (!active) return;

        if (response?.data?.status === 'AVAILABLE') {
          setStatus(response.data);
        } else {
          setError(response?.error || 'VIIRS model is unavailable.');
        }
      } catch {
        if (active) setError('Could not connect to the VIIRS API.');
      }
    }

    checkModel();

    return () => {
      active = false;
    };
  }, []);

  function handleChange(event) {
    const { name, value } = event.target;

    setWeather((previous) => ({
      ...previous,
      [name]: Number(value),
    }));

    setResult(null);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setLoading(true);
    setError('');
    setResult(null);

    try {
      const response = await fireOffApi.predictViirs(weather);

      if (response?.data) {
        setResult(response.data);
      } else {
        setError(response?.error || 'Prediction failed. Please try again.');
      }
    } catch {
      setError('Could not connect to the VIIRS prediction API.');
    } finally {
      setLoading(false);
    }
  }

  const inputStyle = {
    width: '100%',
    padding: '11px 12px',
    borderRadius: '8px',
    border: '1px solid #334155',
    background: '#0f172a',
    color: '#e2e8f0',
    outline: 'none',
    boxSizing: 'border-box',
  };

  return (
    <section style={{ padding: '24px', color: '#e2e8f0' }}>
      <div style={{ marginBottom: '22px' }}>
        <h2 style={{ fontSize: '24px', margin: '0 0 8px' }}>
          VIIRS Detection Model
        </h2>
        <p style={{ color: '#94a3b8', margin: 0 }}>
          Analyze weather inputs against historical recorded VIIRS detection patterns.
        </p>
      </div>

      <div
        style={{
          padding: '14px 16px',
          borderRadius: '10px',
          background: '#172033',
          marginBottom: '20px',
          border: '1px solid #334155',
        }}
      >
        <strong>Model status: </strong>
        <span style={{ color: status ? '#4ade80' : '#fbbf24' }}>
          {status ? status.status : 'Checking model...'}
        </span>
        {status && (
          <p style={{ color: '#94a3b8', marginBottom: 0, fontSize: '13px' }}>
            Selected threshold: {status.selected_threshold}
          </p>
        )}
      </div>

      <form onSubmit={handleSubmit}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '16px',
          }}
        >
          {fields.map((field) => (
            <label key={field.key} style={{ display: 'block' }}>
              <span
                style={{
                  display: 'block',
                  marginBottom: '7px',
                  fontSize: '13px',
                  color: '#cbd5e1',
                }}
              >
                {field.label}
              </span>

              <input
                type="number"
                name={field.key}
                min={field.min}
                max={field.max}
                step="any"
                value={weather[field.key]}
                onChange={handleChange}
                required
                style={inputStyle}
              />
            </label>
          ))}
        </div>

        <p style={{ color: '#94a3b8', fontSize: '12px', marginTop: '14px' }}>
          These are example input values. Enter actual weather observations
          before using the prediction.
        </p>

        <button
          type="submit"
          disabled={loading || !status}
          style={{
            marginTop: '12px',
            padding: '12px 22px',
            borderRadius: '8px',
            border: 'none',
            background: loading || !status ? '#475569' : '#16a34a',
            color: '#ffffff',
            fontWeight: 600,
            cursor: loading || !status ? 'not-allowed' : 'pointer',
          }}
        >
          {loading ? 'Analyzing...' : 'Run VIIRS Prediction'}
        </button>
      </form>

      {error && (
        <div
          style={{
            marginTop: '20px',
            padding: '14px',
            borderRadius: '8px',
            background: '#451a1a',
            color: '#fecaca',
          }}
        >
          {error}
        </div>
      )}

      {result && (
        <div
          style={{
            marginTop: '24px',
            padding: '20px',
            borderRadius: '12px',
            background: '#172033',
            border: '1px solid #334155',
          }}
        >
          <h3 style={{ marginTop: 0 }}>Prediction Result</h3>

          <p>
            <strong>Result: </strong>
            {result.prediction === 1
              ? 'Recorded VIIRS detection pattern'
              : 'No recorded VIIRS detection pattern'}
          </p>

          <p>
            <strong>Detection score: </strong>
            {result.detection_score_percent}%
          </p>

          <p>
            <strong>Selected threshold: </strong>
            {result.selected_threshold}
          </p>

          <p style={{ color: '#fbbf24', fontSize: '13px' }}>
            {result.warning}
          </p>
        </div>
      )}
    </section>
  );
}

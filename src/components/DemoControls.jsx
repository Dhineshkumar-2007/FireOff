import React from 'react';

// [MEMBER 3] Demo Control Drawer (FSI SMS Box, Time Slider, Wind Slider, Ranger Movement)

export default function DemoControls({ minutes, setMinutes, windSpeed, setWindSpeed, onParseSms, onTestAlert }) {
  return (
    <div style={{ marginTop: '16px', padding: '16px', background: '#1e293b', borderRadius: '8px' }}>
      <h3 style={{ marginTop: 0 }}>Demo Simulation Controls</h3>
      <label style={{ display: 'block', marginBottom: '8px' }}>
        Time Elapsed: +{minutes} mins
        <input type="range" min="0" max="120" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} style={{ width: '100%' }} />
      </label>
      <label style={{ display: 'block', marginBottom: '12px' }}>
        Wind Speed: {windSpeed} km/h
        <input type="range" min="0" max="60" value={windSpeed} onChange={(e) => setWindSpeed(Number(e.target.value))} style={{ width: '100%' }} />
      </label>
      <button onClick={onTestAlert}>Test Trap Vibration & Voice Alert</button>
    </div>
  );
}

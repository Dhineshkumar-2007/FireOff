import React from 'react';

// [MEMBER 3] High-Contrast Fog/Smoke Glance HUD
// TODO: Full-screen giant directional arrow rotated by nextBearing + Red/Green danger screen.

export default function GlanceHud({ nextBearing = 135, distanceMeters = 240, dangerLevel = 'SAFE', onExitHud }) {
  const isTrap = dangerLevel === 'TRAP';
  return (
    <div style={{
      background: isTrap ? '#dc2626' : '#15803d',
      padding: '24px',
      borderRadius: '12px',
      textAlign: 'center'
    }}>
      <h2>{isTrap ? 'TRAP WARNING — REROUTING' : 'SAFE ESCAPE CORRIDOR'}</h2>
      <p style={{ fontSize: '2rem', fontWeight: 'bold' }}>{nextBearing}° • {distanceMeters}m</p>
      <button onClick={onExitHud}>Back to Map</button>
    </div>
  );
}

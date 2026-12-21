import React from 'react';

export default function Dpad({ onMove, compact = false }) {
  const size = compact ? 48 : 58;
  const btn = {
    width: size,
    height: size,
  };

  const cells = [
    null,
    <DpadButton key="up" label="↑" direction={[0, -1]} onMove={onMove} style={btn} />,
    null,
    <DpadButton key="left" label="←" direction={[-1, 0]} onMove={onMove} style={btn} />,
    <div key="center" style={{ ...btn, display: 'grid', placeItems: 'center' }}>
      <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'rgba(255,255,255,0.5)' }} />
    </div>,
    <DpadButton key="right" label="→" direction={[1, 0]} onMove={onMove} style={btn} />,
    null,
    <DpadButton key="down" label="↓" direction={[0, 1]} onMove={onMove} style={btn} />,
    null,
  ];

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(3, ${size}px)`,
        gridTemplateRows: `repeat(3, ${size}px)`,
        gap: compact ? 6 : 7,
        justifyContent: 'center',
      }}
      aria-label="Ranger movement D-pad"
    >
      {cells}
    </div>
  );
}

function DpadButton({ label, direction, onMove, style }) {
  return (
    <button
      type="button"
      className="dpad-btn"
      style={style}
      onClick={() => onMove(direction[0], direction[1])}
      aria-label={`Move ${label}`}
    >
      {label}
    </button>
  );
}

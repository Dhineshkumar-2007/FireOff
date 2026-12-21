import React from 'react';

/**
 * [MEMBER 3] Demo Control Drawer
 * FSI SMS parse, time/wind sliders, D-pad, and alert test.
 */

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function bearingLabel(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

export default function DemoControls({
  smsText,
  setSmsText,
  onParseSms,
  minutes,
  setMinutes,
  windSpeed,
  setWindSpeed,
  windDeg,
  setWindDeg,
  onMoveRanger,
  onSetFireModeToggle,
  fireMode,
  onTestAlert,
  onResetDemo,
  fireOrigin,
  rangerPos,
  lastSmsResult,
}) {
  const safeMinutes = clamp(Number(minutes) || 0, 0, 120);
  const safeWindSpeed = clamp(Number(windSpeed) || 0, 0, 60);
  const safeWindDeg = clamp(Number(windDeg) || 0, 0, 360);

  return (
    <div
      style={{
        marginTop: 16,
        padding: 14,
        background: 'rgba(15, 23, 42, 0.92)',
        border: '1px solid #334155',
        borderRadius: 12,
        boxShadow: '0 8px 24px rgba(0,0,0,0.25)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', marginBottom: 10 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16, color: '#e2e8f0' }}>Demo Simulation Controls</h3>
          <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
            FSI SMS ingest • slope+wind fire spread • trap-aware escape routing
          </div>
        </div>
        <button
          onClick={onResetDemo}
          style={secondaryBtnStyle}
          type="button"
          title="Reset to demo defaults"
        >
          Reset Demo
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 12 }}>
        {/* SMS Parser */}
        <section style={panelStyle}>
          <div style={panelTitleStyle}>FSI SMS Input (Offline Parser)</div>
          <textarea
            value={smsText}
            onChange={(e) => setSmsText(e.target.value)}
            rows={3}
            placeholder="Paste FSI fire alert SMS..."
            style={{
              width: '100%',
              resize: 'vertical',
              minHeight: 68,
              borderRadius: 8,
              border: '1px solid #475569',
              background: '#020617',
              color: '#e2e8f0',
              padding: 10,
              fontSize: 13,
              lineHeight: 1.35,
              fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
              boxSizing: 'border-box',
            }}
          />
          <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" onClick={onParseSms} style={primaryBtnStyle}>
              Parse Alert & Set Fire Origin
            </button>
            <div style={{ fontSize: 12, color: '#94a3b8' }}>
              {lastSmsResult
                ? lastSmsResult.isValid
                  ? `Mapped to grid (${lastSmsResult.x}, ${lastSmsResult.y}) from ${lastSmsResult.rawLat}, ${lastSmsResult.rawLon}`
                  : `Invalid/outside sector. Fallback used (${lastSmsResult.x}, ${lastSmsResult.y})`
                : 'Awaiting SMS parse'}
            </div>
          </div>
        </section>

        {/* Time + Wind sliders */}
        <section style={panelStyle}>
          <div style={panelTitleStyle}>Fire Simulation</div>

          <label style={labelStyle}>
            <span>Elapsed Time: <strong style={valueStyle}>+{safeMinutes} min</strong></span>
            <input
              type="range"
              min="0"
              max="120"
              step="1"
              value={safeMinutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
              style={sliderStyle}
            />
          </label>

          <label style={labelStyle}>
            <span>Wind Speed: <strong style={valueStyle}>{safeWindSpeed} km/h</strong></span>
            <input
              type="range"
              min="0"
              max="60"
              step="1"
              value={safeWindSpeed}
              onChange={(e) => setWindSpeed(Number(e.target.value))}
              style={sliderStyle}
            />
          </label>

          <label style={{ ...labelStyle, marginBottom: 0 }}>
            <span>
              Wind Direction (blows toward): <strong style={valueStyle}>{safeWindDeg}° {bearingLabel(safeWindDeg)}</strong>
            </span>
            <input
              type="range"
              min="0"
              max="360"
              step="5"
              value={safeWindDeg}
              onChange={(e) => setWindDeg(Number(e.target.value))}
              style={sliderStyle}
            />
          </label>
        </section>

        {/* Ranger controls */}
        <section style={panelStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={panelTitleStyle}>Ranger Controls (Touch D-Pad)</div>
            <button
              type="button"
              onClick={onSetFireModeToggle}
              style={{
                ...secondaryBtnStyle,
                borderColor: fireMode ? '#f59e0b' : '#475569',
                color: fireMode ? '#fde68a' : '#cbd5e1',
                background: fireMode ? 'rgba(245, 158, 11, 0.12)' : '#0f172a',
              }}
            >
              {fireMode ? 'Mode: Set Fire Origin (Tap Map)' : 'Mode: Move Ranger'}
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 12, alignItems: 'center' }}>
            <div style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.5 }}>
              <div>Ranger: <span style={monoValue}>{rangerPos ? `(${rangerPos.x}, ${rangerPos.y})` : '--'}</span></div>
              <div>Fire origin: <span style={monoValue}>{fireOrigin ? `(${fireOrigin.x}, ${fireOrigin.y})` : '--'}</span></div>
              <div style={{ marginTop: 6, color: '#64748b' }}>
                Tip: Use arrow keys on desktop, D-pad on mobile, or tap the map.
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '44px 44px 44px', gridTemplateRows: '44px 44px 44px', gap: 6, justifySelf: 'end' }}>
              <div />
              <DpadButton label="↑" onClick={() => onMoveRanger(0, -1)} />
              <div />
              <DpadButton label="←" onClick={() => onMoveRanger(-1, 0)} />
              <DpadButton label="•" onClick={() => onMoveRanger(0, 0)} subtle />
              <DpadButton label="→" onClick={() => onMoveRanger(1, 0)} />
              <div />
              <DpadButton label="↓" onClick={() => onMoveRanger(0, 1)} />
              <div />
            </div>
          </div>
        </section>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" onClick={onTestAlert} style={dangerBtnStyle}>
            Test Audio & Haptic Alert
          </button>
          <div style={{ fontSize: 12, color: '#94a3b8', alignSelf: 'center' }}>
            Triggers the current alert level (vibration + voice) for field demo.
          </div>
        </div>
      </div>
    </div>
  );
}

function DpadButton({ label, onClick, subtle = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        width: 44,
        height: 44,
        borderRadius: 10,
        border: '1px solid #475569',
        background: subtle ? '#111827' : '#1e293b',
        color: '#e2e8f0',
        fontSize: 18,
        fontWeight: 800,
        cursor: 'pointer',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.05)',
      }}
      aria-label={`Move ${label}`}
    >
      {label}
    </button>
  );
}

const panelStyle = {
  background: '#0b1220',
  border: '1px solid #1f2a44',
  borderRadius: 10,
  padding: 12,
};

const panelTitleStyle = {
  fontSize: 12,
  color: '#93c5fd',
  fontWeight: 800,
  letterSpacing: 0.5,
  textTransform: 'uppercase',
  marginBottom: 8,
};

const labelStyle = {
  display: 'block',
  marginBottom: 10,
  fontSize: 13,
  color: '#cbd5e1',
};

const valueStyle = { color: '#f8fafc' };
const monoValue = {
  fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
  color: '#e2e8f0',
};

const sliderStyle = { width: '100%', marginTop: 6, accentColor: '#22c55e' };

const primaryBtnStyle = {
  border: '1px solid #16a34a',
  background: '#166534',
  color: '#ecfdf5',
  borderRadius: 8,
  padding: '9px 12px',
  fontSize: 13,
  fontWeight: 700,
  cursor: 'pointer',
};

const secondaryBtnStyle = {
  border: '1px solid #475569',
  background: '#0f172a',
  color: '#cbd5e1',
  borderRadius: 8,
  padding: '8px 10px',
  fontSize: 12,
  fontWeight: 700,
  cursor: 'pointer',
};

const dangerBtnStyle = {
  border: '1px solid #dc2626',
  background: '#991b1b',
  color: '#fff1f2',
  borderRadius: 8,
  padding: '10px 12px',
  fontSize: 13,
  fontWeight: 800,
  cursor: 'pointer',
};

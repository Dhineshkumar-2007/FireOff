import React, { useEffect, useMemo, useState } from 'react';

/**
 * [MEMBER 3] High-Contrast Fog/Smoke Glance HUD
 * Full-screen glanceable mode for low-visibility conditions.
 */

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function normalizeBearing(bearing) {
  const n = Number(bearing);
  if (!Number.isFinite(n)) return 0;
  return ((Math.round(n) % 360) + 360) % 360;
}

function bearingToCardinal(bearing) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(normalizeBearing(bearing) / 45) % 8;
  return dirs[idx];
}

function paletteForLevel(level) {
  if (level === 'TRAP') {
    return {
      bg: '#b91c1c',
      bg2: '#7f1d1d',
      text: '#fff7f7',
      accent: '#fecaca',
      panel: 'rgba(0,0,0,0.20)',
      label: 'CANYON TRAP',
      sub: 'RAVINE / FIRE ENCROACHMENT',
    };
  }
  if (level === 'WARNING') {
    return {
      bg: '#b45309',
      bg2: '#78350f',
      text: '#fffbeb',
      accent: '#fde68a',
      panel: 'rgba(0,0,0,0.18)',
      label: 'EMBER WARNING',
      sub: 'MOVE WITH CAUTION',
    };
  }
  return {
    bg: '#065f46',
    bg2: '#064e3b',
    text: '#ecfdf5',
    accent: '#bbf7d0',
    panel: 'rgba(0,0,0,0.16)',
    label: 'SAFE CORRIDOR',
    sub: 'FOLLOW ESCAPE BEARING',
  };
}

function formatDistance(distanceMeters) {
  const d = Math.max(0, Math.round(Number(distanceMeters) || 0));
  if (d >= 1000) {
    const km = d / 1000;
    return `${km % 1 === 0 ? km.toFixed(0) : km.toFixed(1)} km`;
  }
  return `${d} m`;
}

export default function GlanceHud({
  nextBearing = 0,
  distanceMeters = 0,
  alertLevel = 'SAFE',
  targetType = 'safe_exit',
  onExitHud,
  onTestAlert,
}) {
  const [pulseOn, setPulseOn] = useState(true);

  useEffect(() => {
    if (alertLevel !== 'TRAP') {
      setPulseOn(true);
      return undefined;
    }
    const id = window.setInterval(() => setPulseOn((v) => !v), 450);
    return () => window.clearInterval(id);
  }, [alertLevel]);

  const bearing = normalizeBearing(nextBearing);
  const cardinal = bearingToCardinal(bearing);
  const distanceText = formatDistance(distanceMeters);
  const palette = paletteForLevel(alertLevel);

  const targetLabel = targetType === 'water' ? 'WATER STREAM' : 'SAFE EXIT';
  const mainLine = `${bearing}\u00B0 ${cardinal} \u2022 ${distanceText} TO ${targetLabel}`;

  const bg = useMemo(() => {
    if (alertLevel === 'TRAP') {
      return pulseOn ? palette.bg : palette.bg2;
    }
    return `linear-gradient(180deg, ${palette.bg} 0%, ${palette.bg2} 100%)`;
  }, [alertLevel, pulseOn, palette]);

  return (
    <div
      role="region"
      aria-label="Glance HUD mode"
      style={{
        minHeight: 'calc(100vh - 190px)',
        borderRadius: 16,
        padding: 16,
        background: bg,
        color: palette.text,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        boxShadow: 'inset 0 0 0 2px rgba(255,255,255,0.15), 0 12px 40px rgba(0,0,0,0.35)',
        transition: 'background 120ms linear',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start' }}>
        <div>
          <div
            style={{
              fontSize: 14,
              fontWeight: 800,
              letterSpacing: 1.2,
              color: palette.accent,
              textTransform: 'uppercase',
            }}
          >
            Glance Fog HUD
          </div>
          <div style={{ fontSize: 12, opacity: 0.9, marginTop: 4 }}>
            Zero-visibility mode • Read in 1 second
          </div>
        </div>

        <button
          onClick={onExitHud}
          style={{
            border: '1px solid rgba(255,255,255,0.35)',
            background: 'rgba(0,0,0,0.2)',
            color: palette.text,
            borderRadius: 10,
            padding: '10px 12px',
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          Back to Map
        </button>
      </div>

      <div style={{ textAlign: 'center', padding: '12px 8px' }}>
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 'min(58vw, 280px)',
            height: 'min(58vw, 280px)',
            borderRadius: '50%',
            background: palette.panel,
            border: '2px solid rgba(255,255,255,0.25)',
            boxShadow: '0 0 0 6px rgba(0,0,0,0.08) inset',
            margin: '8px auto 14px',
            position: 'relative',
          }}
        >
          <div
            style={{
              position: 'absolute',
              inset: 14,
              borderRadius: '50%',
              border: '1px dashed rgba(255,255,255,0.25)',
            }}
          />
          <div
            aria-hidden="true"
            style={{
              transform: `rotate(${bearing}deg)`,
              transition: 'transform 160ms linear',
              width: '100%',
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 'min(28vw, 150px)',
              lineHeight: 1,
              textShadow: '0 4px 18px rgba(0,0,0,0.35)',
              filter: 'drop-shadow(0 0 8px rgba(255,255,255,0.15))',
            }}
          >
            <span style={{ transform: 'translateY(-6px)' }}>↑</span>
          </div>
          <div
            style={{
              position: 'absolute',
              bottom: 16,
              left: 0,
              right: 0,
              textAlign: 'center',
              fontSize: 14,
              fontWeight: 800,
              letterSpacing: 1.2,
              color: palette.accent,
            }}
          >
            {cardinal}
          </div>
        </div>

        <div
          style={{
            fontSize: clamp(Math.round((typeof window !== 'undefined' ? window.innerWidth : 400) / 12), 28, 54),
            lineHeight: 1.05,
            fontWeight: 900,
            letterSpacing: 0.5,
            textShadow: '0 2px 10px rgba(0,0,0,0.28)',
            marginBottom: 10,
            wordBreak: 'break-word',
          }}
        >
          {mainLine}
        </div>

        <div
          style={{
            display: 'inline-block',
            padding: '10px 14px',
            borderRadius: 999,
            background: 'rgba(0,0,0,0.2)',
            border: '1px solid rgba(255,255,255,0.22)',
            fontSize: 14,
            fontWeight: 800,
            letterSpacing: 1.1,
            textTransform: 'uppercase',
            color: palette.accent,
          }}
        >
          {palette.label}
        </div>

        <div style={{ marginTop: 10, fontSize: 14, fontWeight: 700, opacity: 0.95 }}>
          {palette.sub}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <div
          style={{
            background: 'rgba(0,0,0,0.18)',
            border: '1px solid rgba(255,255,255,0.18)',
            borderRadius: 12,
            padding: 12,
          }}
        >
          <div style={{ fontSize: 11, opacity: 0.85, letterSpacing: 0.8, textTransform: 'uppercase' }}>Bearing</div>
          <div style={{ fontSize: 28, fontWeight: 900, marginTop: 2 }}>{bearing}°</div>
        </div>
        <div
          style={{
            background: 'rgba(0,0,0,0.18)',
            border: '1px solid rgba(255,255,255,0.18)',
            borderRadius: 12,
            padding: 12,
          }}
        >
          <div style={{ fontSize: 11, opacity: 0.85, letterSpacing: 0.8, textTransform: 'uppercase' }}>Distance</div>
          <div style={{ fontSize: 28, fontWeight: 900, marginTop: 2 }}>{distanceText}</div>
        </div>
      </div>

      <div style={{ marginTop: 12, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <button
          onClick={onTestAlert}
          style={{
            flex: '1 1 180px',
            border: '1px solid rgba(255,255,255,0.28)',
            background: 'rgba(0,0,0,0.22)',
            color: palette.text,
            borderRadius: 10,
            padding: '12px 14px',
            fontWeight: 800,
            cursor: 'pointer',
          }}
        >
          Test Audio & Haptic Alert
        </button>
        <div
          style={{
            flex: '2 1 220px',
            fontSize: 12,
            opacity: 0.9,
            alignSelf: 'center',
            lineHeight: 1.35,
          }}
        >
          {alertLevel === 'TRAP'
            ? 'Immediate danger nearby. Move now along the indicated bearing.'
            : alertLevel === 'WARNING'
            ? 'Embers or fire risk nearby. Keep moving toward safer ground.'
            : 'Corridor stable. Continue to the safe exit.'}
        </div>
      </div>
    </div>
  );
}

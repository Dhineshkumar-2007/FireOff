import React, { useEffect, useMemo, useRef, useState } from 'react';

/**
 * [MEMBER 3] HTML5 Canvas Tactical Map
 * - 40x40 terrain grid (elevation-tinted fuels)
 * - Fire / ember / trap overlays
 * - A* safe route + ranger/fire markers
 * - Click to move ranger (or set fire origin in "Set Fire Mode")
 * - Arrow keys move ranger
 */

const FUEL_COLORS = {
  eucalyptus: [92, 98, 52], // olive/amber tint
  shola: [16, 92, 58], // deep emerald green
  grassland: [52, 72, 58], // dark slate-green
  water: [34, 211, 238], // bright cyan
  safe_exit: [34, 197, 94], // glowing green
};

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpRgb(a, b, t) {
  return [
    Math.round(lerp(a[0], b[0], t)),
    Math.round(lerp(a[1], b[1], t)),
    Math.round(lerp(a[2], b[2], t)),
  ];
}

function rgba(rgb, a) {
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
}

function elevationShade(cell, minElev, maxElev) {
  const span = Math.max(1, maxElev - minElev);
  const t = clamp((cell.elevation - minElev) / span, 0, 1);
  // Higher elevation = slightly brighter/warmer tint; lower = darker/cooler.
  const lift = lerp(-18, 20, t);
  return lift;
}

function fuelColor(cell, minElev, maxElev) {
  const base = FUEL_COLORS[cell.fuel] || [60, 60, 60];
  const lift = elevationShade(cell, minElev, maxElev);
  const shaded = [
    clamp(base[0] + lift, 0, 255),
    clamp(base[1] + lift, 0, 255),
    clamp(base[2] + lift, 0, 255),
  ];
  return shaded;
}

function inBounds(grid, x, y) {
  return y >= 0 && y < grid.length && x >= 0 && x < (grid[0]?.length ?? 0);
}

function drawGrid(ctx, grid, cellSize, dprScale) {
  const size = grid.length;
  let minElev = Infinity;
  let maxElev = -Infinity;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const e = grid[y][x].elevation;
      if (e < minElev) minElev = e;
      if (e > maxElev) maxElev = e;
    }
  }

  // Base terrain
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cell = grid[y][x];
      const px = x * cellSize;
      const py = y * cellSize;
      ctx.fillStyle = rgba(fuelColor(cell, minElev, maxElev), 1);
      ctx.fillRect(px, py, cellSize, cellSize);

      // Subtle contour/elevation banding to make ridges/ravines visible.
      const band = Math.floor(cell.elevation / 25);
      if (band % 2 === 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.025)';
        ctx.fillRect(px, py, cellSize, cellSize);
      }
    }
  }

  // Canyon/chimney wall emphasis (steep slopes) for visual readability.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cell = grid[y][x];
      if (cell.slopeDeg >= 18) {
        const alpha = clamp((cell.slopeDeg - 18) / 25, 0.08, 0.35);
        const px = x * cellSize;
        const py = y * cellSize;
        ctx.fillStyle = `rgba(15, 23, 42, ${alpha})`;
        ctx.fillRect(px, py, cellSize, cellSize);

        // Add a faint edge line on very steep walls.
        if (cell.slopeDeg >= 24) {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
          ctx.lineWidth = Math.max(1, dprScale);
          ctx.strokeRect(px + 0.5, py + 0.5, cellSize - 1, cellSize - 1);
        }
      }
    }
  }

  // Water shimmer/stream highlight
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cell = grid[y][x];
      if (cell.fuel !== 'water') continue;
      const px = x * cellSize;
      const py = y * cellSize;
      ctx.fillStyle = 'rgba(165, 243, 252, 0.22)';
      ctx.fillRect(px, py, cellSize, cellSize);
      ctx.strokeStyle = 'rgba(103, 232, 249, 0.35)';
      ctx.lineWidth = Math.max(1, dprScale);
      ctx.beginPath();
      ctx.moveTo(px + cellSize * 0.2, py + cellSize * 0.7);
      ctx.lineTo(px + cellSize * 0.8, py + cellSize * 0.3);
      ctx.stroke();
    }
  }

  // Safe-exit markers (glowing)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cell = grid[y][x];
      if (cell.fuel !== 'safe_exit') continue;
      const cx = x * cellSize + cellSize / 2;
      const cy = y * cellSize + cellSize / 2;
      const r = cellSize * 0.32;
      ctx.save();
      ctx.shadowColor = 'rgba(34, 197, 94, 0.9)';
      ctx.shadowBlur = cellSize * 0.8;
      ctx.fillStyle = 'rgba(34, 197, 94, 0.9)';
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = 'rgba(220, 252, 231, 0.95)';
      ctx.lineWidth = Math.max(1.5, dprScale * 1.2);
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.7, cy);
      ctx.lineTo(cx + r * 0.7, cy);
      ctx.moveTo(cx, cy - r * 0.7);
      ctx.lineTo(cx, cy + r * 0.7);
      ctx.stroke();
    }
  }
}

function drawFireAndEmbers(ctx, grid, cellSize, frameMs) {
  const size = grid.length;
  const pulse = 0.5 + 0.5 * Math.sin(frameMs / 220);

  // Fire overlay
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cell = grid[y][x];
      if (cell.fuel === 'water') continue;
      if (cell.fireRisk <= 0.2) continue;
      const px = x * cellSize;
      const py = y * cellSize;
      const t = clamp((cell.fireRisk - 0.2) / 0.8, 0, 1);
      const hot = lerpRgb([251, 146, 60], [220, 38, 38], t); // orange -> red
      const alpha = lerp(0.18, 0.78, t);
      ctx.fillStyle = rgba(hot, alpha);
      ctx.fillRect(px, py, cellSize, cellSize);

      // Hot core glow
      if (cell.fireRisk >= 0.6) {
        ctx.fillStyle = `rgba(255, 244, 214, ${0.08 + 0.12 * t * pulse})`;
        ctx.fillRect(px + cellSize * 0.2, py + cellSize * 0.2, cellSize * 0.6, cellSize * 0.6);
      }
    }
  }

  // Ember sparks (downwind spotting risk)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cell = grid[y][x];
      if (cell.fuel === 'water' || cell.fuel === 'shola') continue;
      if (cell.emberRisk <= 0.3) continue;
      if (cell.fireRisk >= 0.6) continue; // already active fire
      const px = x * cellSize;
      const py = y * cellSize;
      const t = clamp((cell.emberRisk - 0.3) / 0.7, 0, 1);
      const a = 0.18 + 0.35 * t * (0.6 + 0.4 * pulse);

      ctx.fillStyle = `rgba(251, 191, 36, ${a})`;
      ctx.fillRect(px, py, cellSize, cellSize);

      // Spark dots
      ctx.fillStyle = `rgba(255, 245, 157, ${0.35 + 0.45 * t * pulse})`;
      const dots = 2 + (cell.emberRisk > 0.6 ? 1 : 0);
      for (let i = 0; i < dots; i++) {
        const ox = (0.2 + 0.3 * i) * cellSize + ((i % 2) * 0.15 * cellSize * pulse);
        const oy = (0.25 + 0.25 * ((i + 1) % 2)) * cellSize + ((i % 2) * -0.08 * cellSize * pulse);
        ctx.fillRect(px + ox, py + oy, Math.max(1, cellSize * 0.12), Math.max(1, cellSize * 0.12));
      }
    }
  }
}

function drawTrapOverlay(ctx, grid, cellSize) {
  const size = grid.length;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cell = grid[y][x];
      if (!cell.isTrap) continue;
      const px = x * cellSize;
      const py = y * cellSize;

      // Hazard stripes
      ctx.save();
      ctx.beginPath();
      ctx.rect(px, py, cellSize, cellSize);
      ctx.clip();
      ctx.fillStyle = 'rgba(245, 158, 11, 0.28)';
      ctx.fillRect(px, py, cellSize, cellSize);
      ctx.strokeStyle = 'rgba(17, 24, 39, 0.75)';
      ctx.lineWidth = Math.max(1, cellSize * 0.16);
      const step = cellSize * 0.45;
      for (let i = -cellSize; i < cellSize * 2; i += step) {
        ctx.beginPath();
        ctx.moveTo(px + i, py);
        ctx.lineTo(px + i - cellSize, py + cellSize);
        ctx.stroke();
      }
      ctx.restore();

      // Border
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.9)';
      ctx.lineWidth = 1;
      ctx.strokeRect(px + 0.5, py + 0.5, cellSize - 1, cellSize - 1);
    }
  }
}

function drawGridLines(ctx, gridSize, cellSize) {
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= gridSize; i++) {
    const p = i * cellSize + 0.5;
    ctx.moveTo(p, 0);
    ctx.lineTo(p, gridSize * cellSize);
    ctx.moveTo(0, p);
    ctx.lineTo(gridSize * cellSize, p);
  }
  ctx.stroke();
}

function drawRoute(ctx, route, cellSize) {
  if (!route || route.length < 2) return;
  const points = route.map(([x, y]) => ({
    x: x * cellSize + cellSize / 2,
    y: y * cellSize + cellSize / 2,
  }));

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Outer glow
  ctx.shadowColor = 'rgba(34, 197, 94, 0.95)';
  ctx.shadowBlur = cellSize * 0.9;
  ctx.strokeStyle = 'rgba(74, 222, 128, 0.95)';
  ctx.lineWidth = Math.max(2, cellSize * 0.28);
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  ctx.stroke();

  // Inner core
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(220, 252, 231, 0.95)';
  ctx.lineWidth = Math.max(1, cellSize * 0.1);
  ctx.stroke();

  // Direction chevrons
  ctx.fillStyle = 'rgba(240, 253, 244, 0.95)';
  for (let i = 1; i < points.length - 1; i += 2) {
    const a = points[i - 1];
    const b = points[i + 1];
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const p = points[i];
    const size = cellSize * 0.22;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(size, 0);
    ctx.lineTo(-size * 0.7, -size * 0.55);
    ctx.lineTo(-size * 0.7, size * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function drawOrigin(ctx, origin, cellSize) {
  if (!origin) return;
  const cx = origin.x * cellSize + cellSize / 2;
  const cy = origin.y * cellSize + cellSize / 2;
  const r = cellSize * 0.35;

  ctx.save();
  ctx.shadowColor = 'rgba(249, 115, 22, 1)';
  ctx.shadowBlur = cellSize * 0.9;
  ctx.fillStyle = 'rgba(249, 115, 22, 0.95)';
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.quadraticCurveTo(cx + r * 0.9, cy - r * 0.1, cx, cy + r);
  ctx.quadraticCurveTo(cx - r * 0.9, cy - r * 0.1, cx, cy - r);
  ctx.fill();

  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(254, 240, 138, 0.95)';
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 0.45);
  ctx.quadraticCurveTo(cx + r * 0.4, cy, cx, cy + r * 0.55);
  ctx.quadraticCurveTo(cx - r * 0.4, cy, cx, cy - r * 0.45);
  ctx.fill();
  ctx.restore();
}

function drawRanger(ctx, rangerPos, cellSize, frameMs) {
  if (!rangerPos) return;
  const cx = rangerPos.x * cellSize + cellSize / 2;
  const cy = rangerPos.y * cellSize + cellSize / 2;
  const pulse = 0.5 + 0.5 * Math.sin(frameMs / 260);
  const baseR = cellSize * 0.22;

  ctx.save();
  // Pulse ring
  ctx.strokeStyle = `rgba(96, 165, 250, ${0.25 + pulse * 0.35})`;
  ctx.lineWidth = Math.max(1.5, cellSize * 0.08);
  ctx.beginPath();
  ctx.arc(cx, cy, baseR + cellSize * (0.18 + pulse * 0.18), 0, Math.PI * 2);
  ctx.stroke();

  // Beacon
  ctx.shadowColor = 'rgba(59, 130, 246, 1)';
  ctx.shadowBlur = cellSize * 0.9;
  ctx.fillStyle = 'rgba(59, 130, 246, 0.98)';
  ctx.beginPath();
  ctx.arc(cx, cy, baseR, 0, Math.PI * 2);
  ctx.fill();

  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(219, 234, 254, 0.98)';
  ctx.lineWidth = Math.max(1.5, cellSize * 0.08);
  ctx.stroke();

  ctx.fillStyle = 'rgba(239, 246, 255, 0.95)';
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(1.5, cellSize * 0.07), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawLegendOverlayText(ctx, width, height, dprScale) {
  // Small on-canvas hint (subtle) to reinforce tactical read.
  const pad = 8 * dprScale;
  const text = '40x40 • 100m/cell • 4km x 4km';
  ctx.save();
  ctx.font = `${11 * dprScale}px system-ui, sans-serif`;
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
  ctx.fillText(text, pad, height - pad);
  ctx.restore();
}

export default function TacticalMap({
  grid,
  safeRoute = [],
  rangerPos,
  fireOrigin,
  onMoveRanger,
  onSetFireOrigin,
  interactionMode = 'move', // 'move' | 'fire'
}) {
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const [sizePx, setSizePx] = useState(640);
  const [frameMs, setFrameMs] = useState(0);

  // Animate embers/pulse.
  useEffect(() => {
    let raf = 0;
    const tick = (t) => {
      setFrameMs(t);
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, []);

  // Responsive square canvas.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;

    const update = () => {
      const w = el.clientWidth || 640;
      const next = Math.max(280, Math.floor(w));
      setSizePx(next);
    };
    update();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => update());
      ro.observe(el);
      return () => ro.disconnect();
    }

    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const gridSize = grid?.length ?? 40;

  const handlers = useMemo(() => {
    function getCellFromEvent(evt) {
      const canvas = canvasRef.current;
      if (!canvas || !grid?.length) return null;
      const rect = canvas.getBoundingClientRect();
      const relX = clamp(evt.clientX - rect.left, 0, rect.width - 0.001);
      const relY = clamp(evt.clientY - rect.top, 0, rect.height - 0.001);
      const x = Math.floor((relX / rect.width) * gridSize);
      const y = Math.floor((relY / rect.height) * gridSize);
      if (!inBounds(grid, x, y)) return null;
      return { x, y };
    }

    function handleClick(evt) {
      const cell = getCellFromEvent(evt);
      if (!cell) return;
      if (interactionMode === 'fire') {
        onSetFireOrigin?.(cell);
      } else {
        onMoveRanger?.(cell);
      }
    }

    function handleKeyDown(evt) {
      if (!rangerPos) return;
      const key = evt.key;
      let dx = 0;
      let dy = 0;
      if (key === 'ArrowUp') dy = -1;
      else if (key === 'ArrowDown') dy = 1;
      else if (key === 'ArrowLeft') dx = -1;
      else if (key === 'ArrowRight') dx = 1;
      else return;

      const nx = clamp(rangerPos.x + dx, 0, gridSize - 1);
      const ny = clamp(rangerPos.y + dy, 0, gridSize - 1);
      if (nx === rangerPos.x && ny === rangerPos.y) return;
      evt.preventDefault();
      onMoveRanger?.({ x: nx, y: ny });
    }

    return { handleClick, handleKeyDown };
  }, [grid, gridSize, interactionMode, onMoveRanger, onSetFireOrigin, rangerPos]);

  // Draw.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !grid?.length) return;

    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const w = sizePx;
    const h = sizePx;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const cellSize = w / gridSize;
    drawGrid(ctx, grid, cellSize, dpr);
    drawFireAndEmbers(ctx, grid, cellSize, frameMs);
    drawTrapOverlay(ctx, grid, cellSize);
    drawGridLines(ctx, gridSize, cellSize);
    drawRoute(ctx, safeRoute, cellSize);
    drawOrigin(ctx, fireOrigin, cellSize);
    drawRanger(ctx, rangerPos, cellSize, frameMs);
    drawLegendOverlayText(ctx, w, h, 1);
  }, [grid, safeRoute, rangerPos, fireOrigin, sizePx, gridSize, frameMs]);

  return (
    <div ref={wrapRef} style={{ width: '100%' }}>
      <div
        style={{
          border: '1px solid #334155',
          borderRadius: 12,
          padding: 8,
          background: 'linear-gradient(180deg, #0b1220 0%, #0f172a 100%)',
          boxShadow: '0 0 0 1px rgba(148,163,184,0.08), 0 10px 30px rgba(0,0,0,0.35)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 8, alignItems: 'center' }}>
          <div style={{ fontSize: 12, color: '#93c5fd', letterSpacing: 0.4, fontWeight: 700 }}>
            TACTICAL TERRAIN MAP
          </div>
          <div style={{ fontSize: 11, color: '#94a3b8' }}>
            {interactionMode === 'fire' ? 'Click map to set fire origin' : 'Click map / use arrow keys to move ranger'}
          </div>
        </div>

        <canvas
          ref={canvasRef}
          onClick={handlers.handleClick}
          onKeyDown={handlers.handleKeyDown}
          tabIndex={0}
          aria-label="Tactical fire map. Click to place ranger or fire origin. Use arrow keys to move ranger."
          style={{
            width: '100%',
            height: 'auto',
            display: 'block',
            borderRadius: 8,
            cursor: interactionMode === 'fire' ? 'crosshair' : 'pointer',
            outline: 'none',
            touchAction: 'manipulation',
            background: '#020617',
          }}
        />

        <div
          style={{
            marginTop: 8,
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            gap: 6,
            fontSize: 11,
            color: '#cbd5e1',
          }}
        >
          <LegendSwatch color="#5c6234" label="Eucalyptus (volatile)" />
          <LegendSwatch color="#105c3a" label="Shola (damp barrier)" />
          <LegendSwatch color="#34483a" label="Grassland" />
          <LegendSwatch color="#22d3ee" label="Water / stream" />
          <LegendSwatch color="#22c55e" label="Safe exit / route" />
          <LegendSwatch color="#f59e0b" label="Trap / ember risk" />
        </div>
      </div>
    </div>
  );
}

function LegendSwatch({ color, label }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
      <span
        style={{
          width: 10,
          height: 10,
          borderRadius: 2,
          background: color,
          boxShadow: '0 0 0 1px rgba(255,255,255,0.15) inset',
          flex: '0 0 auto',
        }}
      />
      <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
    </div>
  );
}

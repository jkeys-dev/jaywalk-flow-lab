import { DIRECTION_HEADING, DIRECTION_RIGHT, getApproachArmAxis } from '../sim/geometry';
import type { TrafficSimulation } from '../sim/engine';
import type { Direction } from '../sim/types';

export interface RenderOptions {
  showForces: boolean;
  showSightlines: boolean;
  showBadges: boolean;
  title?: string;
  subtitle?: string;
}

const ARMS: readonly Direction[] = ['E', 'W', 'N', 'S'];

/**
 * Renders a top-down metric view of the 4-way intersection, physical modifications,
 * IDM vehicles, SFM pedestrians, and real-time event badges onto a Canvas 2D context.
 */
export function renderSimulation(
  canvas: HTMLCanvasElement,
  sim: TrafficSimulation,
  opts: RenderOptions
): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(240, Math.floor(rect.width));
  const cssH = Math.max(240, Math.floor(rect.height));

  if (canvas.width !== Math.floor(cssW * dpr) || canvas.height !== Math.floor(cssH * dpr)) {
    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);

  // View window in meters centered on origin (-viewHalf .. +viewHalf)
  const viewHalfMeters = 39;
  const minDim = Math.min(cssW, cssH);
  const pxPerMeter = minDim / (viewHalfMeters * 2);
  const cx = cssW / 2;
  const cy = cssH / 2;

  const toX = (mx: number) => cx + mx * pxPerMeter;
  const toY = (my: number) => cy + my * pxPerMeter;
  const toLen = (m: number) => m * pxPerMeter;

  // 1. Background urban ground & subtle 5m metric grid
  ctx.fillStyle = '#0c121e';
  ctx.fillRect(0, 0, cssW, cssH);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
  ctx.lineWidth = 1;
  const gridStep = 5;
  const maxGrid = Math.ceil(Math.max(cssW, cssH) / (2 * pxPerMeter) / gridStep) * gridStep;
  ctx.beginPath();
  for (let m = -maxGrid; m <= maxGrid; m += gridStep) {
    const gx = toX(m);
    const gy = toY(m);
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, cssH);
    ctx.moveTo(0, gy);
    ctx.lineTo(cssW, gy);
  }
  ctx.stroke();

  const geom = sim.geometry;
  const cfg = sim.config;
  const curbW = geom.curbHalfWidth;
  const roadPx = toLen(curbW * 2);
  const sidewalkWidthM = 4.2;

  // 2. Sidewalk apron
  ctx.fillStyle = '#182234';
  const swHalf = curbW + sidewalkWidthM;
  ctx.fillRect(0, toY(-swHalf), cssW, toLen(swHalf * 2));
  ctx.fillRect(toX(-swHalf), 0, toLen(swHalf * 2), cssH);

  // 3. Asphalt roadway (Horizontal + Vertical)
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, toY(-curbW), cssW, roadPx);
  ctx.fillRect(toX(-curbW), 0, roadPx, cssH);

  // Subtle parked-car shoulder zone shading (shows what curb extensions reclaim)
  const travelW = geom.travelHalfWidth;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
  // Horizontal top & bottom shoulders
  ctx.fillRect(0, toY(-curbW), cssW, toLen(curbW - travelW));
  ctx.fillRect(0, toY(travelW), cssW, toLen(curbW - travelW));
  // Vertical left & right shoulders
  ctx.fillRect(toX(-curbW), 0, toLen(curbW - travelW), cssH);
  ctx.fillRect(toX(travelW), 0, toLen(curbW - travelW), cssH);

  // Clear center intersection box asphalt
  ctx.fillStyle = '#202d42';
  ctx.fillRect(
    toX(-geom.boxHalfWidth),
    toY(-geom.boxHalfWidth),
    toLen(geom.boxHalfWidth * 2),
    toLen(geom.boxHalfWidth * 2)
  );

  // Parked-car occlusion silhouettes along unreclaimed curb shoulders
  if (cfg.curbExtensionMeters < 1.9) {
    ctx.fillStyle = 'rgba(71, 85, 105, 0.42)';
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.35)';
    ctx.lineWidth = 1;
    const parkOffsets = [geom.boxHalfWidth + 6.5, geom.boxHalfWidth + 14.5, geom.boxHalfWidth + 22.5];
    for (const dir of ARMS) {
      const axis = getApproachArmAxis(dir);
      const perp = DIRECTION_RIGHT[dir];
      const isHoriz = dir === 'E' || dir === 'W';
      for (const d of parkOffsets) {
        if (Math.abs(d - geom.crosswalkDist) < 4.5) continue;
        for (const side of [-1, 1] as const) {
          const px = axis.x * d + perp.x * side * (travelW + (curbW - travelW) / 2);
          const py = axis.y * d + perp.y * side * (travelW + (curbW - travelW) / 2);
          const w = isHoriz ? 4.2 : 1.7;
          const h = isHoriz ? 1.7 : 4.2;
          ctx.fillRect(toX(px - w / 2), toY(py - h / 2), toLen(w), toLen(h));
          ctx.strokeRect(toX(px - w / 2), toY(py - h / 2), toLen(w), toLen(h));
        }
      }
    }
  }

  // 4. Center double-yellow lane dividers
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.55)';
  ctx.lineWidth = Math.max(1.2, toLen(0.14));
  ctx.setLineDash([toLen(2.2), toLen(1.8)]);
  const box = geom.boxHalfWidth;
  ctx.beginPath();
  // West arm
  ctx.moveTo(0, toY(0));
  ctx.lineTo(toX(-box), toY(0));
  // East arm
  ctx.moveTo(toX(box), toY(0));
  ctx.lineTo(cssW, toY(0));
  // North arm
  ctx.moveTo(toX(0), 0);
  ctx.lineTo(toX(0), toY(-box));
  // South arm
  ctx.moveTo(toX(0), toY(box));
  ctx.lineTo(toX(0), cssH);
  ctx.stroke();
  ctx.setLineDash([]);

  // 5. Curb Bulb-Outs (Curb Extensions)
  for (const bulb of geom.bulbOuts) {
    ctx.fillStyle = '#334155';
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(
      toX(bulb.x - bulb.width / 2),
      toY(bulb.y - bulb.height / 2),
      toLen(bulb.width),
      toLen(bulb.height),
      toLen(0.45)
    );
    ctx.fill();
    ctx.stroke();
  }

  // 6. Crosswalks + Setback "Behind-Car Pocket" highlight
  for (const cw of geom.crosswalks) {
    const isHorizArm = cw.arm === 'E' || cw.arm === 'W';
    const stripeCount = 7;
    const span = cw.spanLength;
    const step = span / stripeCount;

    if (cw.isBehindStopLine) {
      // Soft emerald tint indicating safe set-back behind-car crossing zone
      ctx.fillStyle = 'rgba(16, 185, 129, 0.14)';
      if (isHorizArm) {
        ctx.fillRect(
          toX(cw.center.x - cw.stripeWidth / 2 - 0.35),
          toY(-span / 2),
          toLen(cw.stripeWidth + 0.7),
          toLen(span)
        );
      } else {
        ctx.fillRect(
          toX(-span / 2),
          toY(cw.center.y - cw.stripeWidth / 2 - 0.35),
          toLen(span),
          toLen(cw.stripeWidth + 0.7)
        );
      }
    }

    ctx.fillStyle = cw.isBehindStopLine
      ? 'rgba(167, 243, 208, 0.78)'
      : 'rgba(226, 232, 240, 0.68)';

    for (let i = 0; i < stripeCount; i++) {
      const offset = -span / 2 + step * (i + 0.22);
      const thick = step * 0.56;
      if (isHorizArm) {
        ctx.fillRect(
          toX(cw.center.x - cw.stripeWidth / 2),
          toY(offset),
          toLen(cw.stripeWidth),
          toLen(thick)
        );
      } else {
        ctx.fillRect(
          toX(offset),
          toY(cw.center.y - cw.stripeWidth / 2),
          toLen(thick),
          toLen(cw.stripeWidth)
        );
      }
    }
  }

  // 7. Raised Center Refuge Islands
  for (const island of geom.refugeIslands) {
    ctx.fillStyle = '#0f766e';
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(
      toX(island.x - island.width / 2),
      toY(island.y - island.length / 2),
      toLen(island.width),
      toLen(island.length),
      toLen(0.45)
    );
    ctx.fill();
    ctx.stroke();

    // Small reflective safety bollards at island ends
    ctx.fillStyle = '#fde047';
    if (island.width > island.length) {
      ctx.beginPath();
      ctx.arc(toX(island.x - island.width / 2 + 0.55), toY(island.y), Math.max(2, toLen(0.24)), 0, Math.PI * 2);
      ctx.arc(toX(island.x + island.width / 2 - 0.55), toY(island.y), Math.max(2, toLen(0.24)), 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(toX(island.x), toY(island.y - island.length / 2 + 0.55), Math.max(2, toLen(0.24)), 0, Math.PI * 2);
      ctx.arc(toX(island.x), toY(island.y + island.length / 2 - 0.55), Math.max(2, toLen(0.24)), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 8. Vehicle Stop Lines + Intersection Control Graphics
  const cycle = sim.simTime % 32;
  const ewGreen = cycle < 14;
  const nsGreen = cycle >= 16 && cycle < 30;

  for (const dir of ARMS) {
    const axis = getApproachArmAxis(dir);
    const perp = DIRECTION_RIGHT[dir];
    const stopX = axis.x * geom.stopLineDist;
    const stopY = axis.y * geom.stopLineDist;

    const p1x = stopX + perp.x * (geom.refugeWidth / 2 + 0.25);
    const p1y = stopY + perp.y * (geom.refugeWidth / 2 + 0.25);
    const p2x = stopX + perp.x * (geom.travelHalfWidth - 0.15);
    const p2y = stopY + perp.y * (geom.travelHalfWidth - 0.15);

    if (cfg.intersectionControl === 'smart-signal') {
      const isEW = dir === 'E' || dir === 'W';
      const green = isEW ? ewGreen : nsGreen;
      ctx.strokeStyle = green ? '#22c55e' : '#ef4444';
      ctx.lineWidth = Math.max(3, toLen(0.45));
    } else if (cfg.intersectionControl === 'four-way-stop') {
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = Math.max(2.5, toLen(0.38));
    } else {
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.7)';
      ctx.lineWidth = Math.max(2, toLen(0.28));
      ctx.setLineDash([toLen(0.6), toLen(0.5)]);
    }

    ctx.beginPath();
    ctx.moveTo(toX(p1x), toY(p1y));
    ctx.lineTo(toX(p2x), toY(p2y));
    ctx.stroke();
    ctx.setLineDash([]);

    // Draw mini STOP octagon at corner for four-way-stop
    if (cfg.intersectionControl === 'four-way-stop') {
      const signX = axis.x * (geom.stopLineDist + 0.5) + perp.x * (curbW + 1.45);
      const signY = axis.y * (geom.stopLineDist + 0.5) + perp.y * (curbW + 1.45);
      ctx.fillStyle = '#dc2626';
      ctx.strokeStyle = '#fecaca';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(toX(signX), toY(signY), Math.max(4, toLen(0.7)), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  // Mini-roundabout central island
  if (cfg.intersectionControl === 'mini-roundabout') {
    ctx.fillStyle = '#1e3a5f';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(toX(0), toY(0), toLen(2.6), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(224, 242, 254, 0.7)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([toLen(1.0), toLen(0.9)]);
    ctx.beginPath();
    ctx.arc(toX(0), toY(0), toLen(3.9), 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 9. Physical Channeling Barriers / Planters (SFM Walls)
  for (const wall of geom.walls) {
    ctx.strokeStyle = wall.kind === 'barrier' ? '#f59e0b' : '#10b981';
    ctx.lineWidth = Math.max(2.6, toLen(0.35));
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(toX(wall.x1), toY(wall.y1));
    ctx.lineTo(toX(wall.x2), toY(wall.y2));
    ctx.stroke();
  }

  // 10. Optional driver sightline cones
  if (opts.showSightlines) {
    for (const v of sim.vehicles) {
      const coneLen = Math.min(geom.sightlineDistance, 22);
      const angle = Math.atan2(v.heading.y, v.heading.x);
      ctx.fillStyle = v.yieldingToPed
        ? 'rgba(245, 158, 11, 0.14)'
        : 'rgba(56, 189, 248, 0.08)';
      ctx.beginPath();
      ctx.moveTo(toX(v.pos.x), toY(v.pos.y));
      ctx.arc(toX(v.pos.x), toY(v.pos.y), toLen(coneLen), angle - 0.22, angle + 0.22);
      ctx.closePath();
      ctx.fill();
    }
  }

  // 11. Vehicles (IDM)
  for (const v of sim.vehicles) {
    ctx.save();
    ctx.translate(toX(v.pos.x), toY(v.pos.y));
    ctx.rotate(Math.atan2(v.heading.y, v.heading.x));

    const lPx = toLen(v.length);
    const wPx = toLen(v.width);

    // Yielding-to-pedestrian outer glow
    if (v.yieldingToPed) {
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-lPx / 2 - 2.5, -wPx / 2 - 2.5, lPx + 5, wPx + 5, 5);
      ctx.stroke();
    }

    // Color vehicle body smoothly by instantaneous speed ratio
    const speedRatio = Math.max(0, Math.min(1, v.speed / Math.max(1, v.desiredSpeed)));
    let bodyColor = '#38bdf8';
    if (v.yieldingToPed) {
      bodyColor = '#f59e0b';
    } else if (speedRatio < 0.2) {
      bodyColor = '#94a3b8';
    } else if (speedRatio < 0.55) {
      bodyColor = '#60a5fa';
    } else {
      bodyColor = '#22d3ee';
    }

    ctx.fillStyle = bodyColor;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(-lPx / 2, -wPx / 2, lPx, wPx, Math.max(2, toLen(0.42)));
    ctx.fill();
    ctx.stroke();

    // Windshield
    ctx.fillStyle = 'rgba(15, 23, 42, 0.65)';
    ctx.fillRect(lPx * 0.08, -wPx * 0.34, lPx * 0.22, wPx * 0.68);

    // Headlights (front = +lPx/2)
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(lPx / 2 - 2, -wPx * 0.36, 2, wPx * 0.2);
    ctx.fillRect(lPx / 2 - 2, wPx * 0.16, 2, wPx * 0.2);

    // Glowing brake lights when decelerating
    if (v.accel < -0.45 || v.speed < 0.25) {
      ctx.fillStyle = '#f43f5e';
      ctx.fillRect(-lPx / 2, -wPx * 0.38, 2.5, wPx * 0.24);
      ctx.fillRect(-lPx / 2, wPx * 0.14, 2.5, wPx * 0.24);
    }

    ctx.restore();
  }

  // 12. Pedestrians (SFM)
  for (const p of sim.pedestrians) {
    const px = toX(p.pos.x);
    const py = toY(p.pos.y);
    const rPx = Math.max(3.2, toLen(p.radius * 1.45));

    // Optional SFM acceleration vector
    if (opts.showForces) {
      const fMag = Math.hypot(p.force.x, p.force.y);
      if (fMag > 0.15) {
        const scale = Math.min(22, fMag * 4.5);
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.75)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + (p.force.x / fMag) * scale, py + (p.force.y / fMag) * scale);
        ctx.stroke();
      }
    }

    let pedColor = '#a5b4fc';
    if (p.delayedVehicle) {
      pedColor = '#f59e0b';
    } else if (
      p.crossedBehindVehicle ||
      p.crossingStyle === 'setback-behind' ||
      p.crossingStyle === 'opportunistic-behind-car'
    ) {
      pedColor = '#10b981';
    } else if (p.crossingStyle === 'opportunistic-midblock') {
      pedColor = '#f43f5e';
    } else if (p.phase === 'waiting-refuge') {
      pedColor = '#34d399';
    }

    ctx.fillStyle = pedColor;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(px, py, rPx, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Subtle velocity heading indicator
    const spd = Math.hypot(p.vel.x, p.vel.y);
    if (spd > 0.2) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + (p.vel.x / spd) * (rPx + 2.5), py + (p.vel.y / spd) * (rPx + 2.5));
      ctx.stroke();
    }
  }

  // 13. Real-time floating event badges
  if (opts.showBadges) {
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    for (const ev of sim.recentEvents) {
      const age = sim.simTime - ev.time;
      const alpha = Math.max(0, 1 - age / 2.4);
      const lift = age * 9;
      const ex = toX(ev.pos.x);
      const ey = toY(ev.pos.y) - 10 - lift;

      let bg = 'rgba(16, 185, 129, 0.9)';
      let fg = '#022c22';
      if (ev.kind === 'near-miss') {
        bg = 'rgba(244, 63, 94, 0.92)';
        fg = '#fff1f2';
      } else if (ev.kind === 'hard-brake' || ev.kind === 'front-yield') {
        bg = 'rgba(245, 158, 11, 0.9)';
        fg = '#451a03';
      }

      ctx.save();
      ctx.globalAlpha = alpha;
      const textW = ctx.measureText(ev.label).width + 10;
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.roundRect(ex - textW / 2, ey - 9, textW, 16, 4);
      ctx.fill();
      ctx.fillStyle = fg;
      ctx.fillText(ev.label, ex, ey + 2.5);
      ctx.restore();
    }
  }

  // 14. Optional corner title overlay (used in A/B split-screen mode)
  if (opts.title) {
    ctx.fillStyle = 'rgba(11, 15, 23, 0.82)';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(10, 10, Math.min(cssW - 20, 270), opts.subtitle ? 44 : 28, 7);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '600 12px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(opts.title, 20, 28);
    if (opts.subtitle) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '500 10.5px ui-monospace, SFMono-Regular, monospace';
      ctx.fillText(opts.subtitle, 20, 44);
    }
  }

  // 15. Direction compass & scale bar in bottom-left
  const scaleMeters = 10;
  const scalePx = toLen(scaleMeters);
  ctx.fillStyle = 'rgba(11, 15, 23, 0.72)';
  ctx.beginPath();
  ctx.roundRect(10, cssH - 32, scalePx + 42, 22, 5);
  ctx.fill();

  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(18, cssH - 21);
  ctx.lineTo(18 + scalePx, cssH - 21);
  ctx.stroke();

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '500 10px ui-monospace, SFMono-Regular, monospace';
  ctx.textAlign = 'left';
  ctx.fillText('10m', 24 + scalePx, cssH - 18);

  // Subtle flow direction watermark
  ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
  ctx.font = '600 10px ui-monospace, SFMono-Regular, monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`t = ${sim.simTime.toFixed(1)}s`, cssW - 14, cssH - 16);

  ctx.restore();
}

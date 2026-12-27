import { DIRECTION_RIGHT, getApproachArmAxis } from '../../sim/geometry';
import type { Direction, EnvironmentConfig, IntersectionGeometry } from '../../sim/types';
import type { Viewport } from './viewport';

const ARMS: readonly Direction[] = ['E', 'W', 'N', 'S'];

export function drawCurbBulbOuts(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  geom: IntersectionGeometry
): void {
  ctx.fillStyle = '#334155';
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 1.4;

  for (const bulb of geom.bulbOuts) {
    ctx.beginPath();
    ctx.roundRect(
      vp.toX(bulb.x - bulb.width / 2),
      vp.toY(bulb.y - bulb.height / 2),
      vp.toLen(bulb.width),
      vp.toLen(bulb.height),
      vp.toLen(0.45)
    );
    ctx.fill();
    ctx.stroke();
  }
}

export function drawCrosswalks(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  geom: IntersectionGeometry
): void {
  const stripeCount = 7;

  for (const cw of geom.crosswalks) {
    const isHorizArm = cw.arm === 'E' || cw.arm === 'W';
    const span = cw.spanLength;
    const step = span / stripeCount;

    // Highlight behind-car setback crossings with a soft emerald zone
    if (cw.isBehindStopLine) {
      ctx.fillStyle = 'rgba(16, 185, 129, 0.14)';
      if (isHorizArm) {
        ctx.fillRect(
          vp.toX(cw.center.x - cw.stripeWidth / 2 - 0.35),
          vp.toY(-span / 2),
          vp.toLen(cw.stripeWidth + 0.7),
          vp.toLen(span)
        );
      } else {
        ctx.fillRect(
          vp.toX(-span / 2),
          vp.toY(cw.center.y - cw.stripeWidth / 2 - 0.35),
          vp.toLen(span),
          vp.toLen(cw.stripeWidth + 0.7)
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
          vp.toX(cw.center.x - cw.stripeWidth / 2),
          vp.toY(offset),
          vp.toLen(cw.stripeWidth),
          vp.toLen(thick)
        );
      } else {
        ctx.fillRect(
          vp.toX(offset),
          vp.toY(cw.center.y - cw.stripeWidth / 2),
          vp.toLen(thick),
          vp.toLen(cw.stripeWidth)
        );
      }
    }
  }
}

export function drawRefugeIslands(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  geom: IntersectionGeometry
): void {
  for (const island of geom.refugeIslands) {
    ctx.fillStyle = '#0f766e';
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(
      vp.toX(island.x - island.width / 2),
      vp.toY(island.y - island.length / 2),
      vp.toLen(island.width),
      vp.toLen(island.length),
      vp.toLen(0.45)
    );
    ctx.fill();
    ctx.stroke();

    // Yellow reflective bollards at both island noses
    const bollardR = Math.max(2, vp.toLen(0.24));
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    if (island.width > island.length) {
      ctx.arc(vp.toX(island.x - island.width / 2 + 0.55), vp.toY(island.y), bollardR, 0, Math.PI * 2);
      ctx.arc(vp.toX(island.x + island.width / 2 - 0.55), vp.toY(island.y), bollardR, 0, Math.PI * 2);
    } else {
      ctx.arc(vp.toX(island.x), vp.toY(island.y - island.length / 2 + 0.55), bollardR, 0, Math.PI * 2);
      ctx.arc(vp.toX(island.x), vp.toY(island.y + island.length / 2 - 0.55), bollardR, 0, Math.PI * 2);
    }
    ctx.fill();
  }
}

export function drawIntersectionControls(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  geom: IntersectionGeometry,
  cfg: EnvironmentConfig,
  simTime: number
): void {
  const cycle = simTime % 32;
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
      const green = dir === 'E' || dir === 'W' ? ewGreen : nsGreen;
      ctx.strokeStyle = green ? '#22c55e' : '#ef4444';
      ctx.lineWidth = Math.max(3, vp.toLen(0.45));
    } else if (cfg.intersectionControl === 'four-way-stop') {
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = Math.max(2.5, vp.toLen(0.38));
    } else {
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.7)';
      ctx.lineWidth = Math.max(2, vp.toLen(0.28));
      ctx.setLineDash([vp.toLen(0.6), vp.toLen(0.5)]);
    }

    ctx.beginPath();
    ctx.moveTo(vp.toX(p1x), vp.toY(p1y));
    ctx.lineTo(vp.toX(p2x), vp.toY(p2y));
    ctx.stroke();
    ctx.setLineDash([]);

    if (cfg.intersectionControl === 'four-way-stop') {
      const signX = axis.x * (geom.stopLineDist + 0.5) + perp.x * (geom.curbHalfWidth + 1.45);
      const signY = axis.y * (geom.stopLineDist + 0.5) + perp.y * (geom.curbHalfWidth + 1.45);
      ctx.fillStyle = '#dc2626';
      ctx.strokeStyle = '#fecaca';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(vp.toX(signX), vp.toY(signY), Math.max(4, vp.toLen(0.7)), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  if (cfg.intersectionControl === 'mini-roundabout') {
    ctx.fillStyle = '#1e3a5f';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(vp.toX(0), vp.toY(0), vp.toLen(2.6), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(224, 242, 254, 0.7)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([vp.toLen(1.0), vp.toLen(0.9)]);
    ctx.beginPath();
    ctx.arc(vp.toX(0), vp.toY(0), vp.toLen(3.9), 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

export function drawChannelingBarriers(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  geom: IntersectionGeometry
): void {
  ctx.lineWidth = Math.max(2.6, vp.toLen(0.35));
  ctx.lineCap = 'round';

  for (const wall of geom.walls) {
    ctx.strokeStyle = wall.kind === 'barrier' ? '#f59e0b' : '#10b981';
    ctx.beginPath();
    ctx.moveTo(vp.toX(wall.x1), vp.toY(wall.y1));
    ctx.lineTo(vp.toX(wall.x2), vp.toY(wall.y2));
    ctx.stroke();
  }
}

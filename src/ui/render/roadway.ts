import { DIRECTION_RIGHT, getApproachArmAxis } from '../../sim/geometry';
import type { Direction, EnvironmentConfig, IntersectionGeometry } from '../../sim/types';
import type { Viewport } from './viewport';

const ARMS: readonly Direction[] = ['E', 'W', 'N', 'S'];
const SIDEWALK_WIDTH_M = 4.2;

export function drawBackgroundGrid(ctx: CanvasRenderingContext2D, vp: Viewport): void {
  ctx.fillStyle = '#0c121e';
  ctx.fillRect(0, 0, vp.cssW, vp.cssH);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
  ctx.lineWidth = 1;
  const gridStep = 5; // 5m urban reference grid
  const maxGrid =
    Math.ceil(Math.max(vp.cssW, vp.cssH) / (2 * vp.pxPerMeter) / gridStep) * gridStep;

  ctx.beginPath();
  for (let m = -maxGrid; m <= maxGrid; m += gridStep) {
    const gx = vp.toX(m);
    const gy = vp.toY(m);
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, vp.cssH);
    ctx.moveTo(0, gy);
    ctx.lineTo(vp.cssW, gy);
  }
  ctx.stroke();
}

export function drawRoadAndSidewalks(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  geom: IntersectionGeometry
): void {
  const curbW = geom.curbHalfWidth;
  const travelW = geom.travelHalfWidth;
  const swHalf = curbW + SIDEWALK_WIDTH_M;

  // Sidewalk aprons
  ctx.fillStyle = '#182234';
  ctx.fillRect(0, vp.toY(-swHalf), vp.cssW, vp.toLen(swHalf * 2));
  ctx.fillRect(vp.toX(-swHalf), 0, vp.toLen(swHalf * 2), vp.cssH);

  // Full curb-to-curb asphalt
  const roadPx = vp.toLen(curbW * 2);
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, vp.toY(-curbW), vp.cssW, roadPx);
  ctx.fillRect(vp.toX(-curbW), 0, roadPx, vp.cssH);

  // Darker parking/shoulder strips (reclaimable by curb bulb-outs)
  const shoulderPx = vp.toLen(curbW - travelW);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
  ctx.fillRect(0, vp.toY(-curbW), vp.cssW, shoulderPx);
  ctx.fillRect(0, vp.toY(travelW), vp.cssW, shoulderPx);
  ctx.fillRect(vp.toX(-curbW), 0, shoulderPx, vp.cssH);
  ctx.fillRect(vp.toX(travelW), 0, shoulderPx, vp.cssH);

  // Central intersection box
  ctx.fillStyle = '#202d42';
  ctx.fillRect(
    vp.toX(-geom.boxHalfWidth),
    vp.toY(-geom.boxHalfWidth),
    vp.toLen(geom.boxHalfWidth * 2),
    vp.toLen(geom.boxHalfWidth * 2)
  );
}

/** Draws curb-parked car silhouettes when bulb-outs have not reclaimed the parking shoulder. */
export function drawParkedCarSilhouettes(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  geom: IntersectionGeometry,
  cfg: EnvironmentConfig
): void {
  if (cfg.curbExtensionMeters >= 1.9) return;

  const shoulderCenter = geom.travelHalfWidth + (geom.curbHalfWidth - geom.travelHalfWidth) / 2;
  const parkOffsets = [
    geom.boxHalfWidth + 6.5,
    geom.boxHalfWidth + 14.5,
    geom.boxHalfWidth + 22.5,
  ];

  ctx.fillStyle = 'rgba(71, 85, 105, 0.42)';
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.35)';
  ctx.lineWidth = 1;

  for (const dir of ARMS) {
    const axis = getApproachArmAxis(dir);
    const perp = DIRECTION_RIGHT[dir];
    const isHoriz = dir === 'E' || dir === 'W';
    const w = isHoriz ? 4.2 : 1.7;
    const h = isHoriz ? 1.7 : 4.2;

    for (const d of parkOffsets) {
      if (Math.abs(d - geom.crosswalkDist) < 4.5) continue;
      for (const side of [-1, 1] as const) {
        const px = axis.x * d + perp.x * side * shoulderCenter;
        const py = axis.y * d + perp.y * side * shoulderCenter;
        ctx.fillRect(vp.toX(px - w / 2), vp.toY(py - h / 2), vp.toLen(w), vp.toLen(h));
        ctx.strokeRect(vp.toX(px - w / 2), vp.toY(py - h / 2), vp.toLen(w), vp.toLen(h));
      }
    }
  }
}

export function drawLaneDividers(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  geom: IntersectionGeometry
): void {
  const box = geom.boxHalfWidth;
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.55)';
  ctx.lineWidth = Math.max(1.2, vp.toLen(0.14));
  ctx.setLineDash([vp.toLen(2.2), vp.toLen(1.8)]);

  ctx.beginPath();
  ctx.moveTo(0, vp.toY(0));
  ctx.lineTo(vp.toX(-box), vp.toY(0));
  ctx.moveTo(vp.toX(box), vp.toY(0));
  ctx.lineTo(vp.cssW, vp.toY(0));
  ctx.moveTo(vp.toX(0), 0);
  ctx.lineTo(vp.toX(0), vp.toY(-box));
  ctx.moveTo(vp.toX(0), vp.toY(box));
  ctx.lineTo(vp.toX(0), vp.cssH);
  ctx.stroke();

  ctx.setLineDash([]);
}

import type { IntersectionGeometry, Pedestrian, Vehicle } from '../../sim/types';
import type { Viewport } from './viewport';

function vehicleBodyColor(v: Vehicle): string {
  if (v.yieldingToPed) return '#f59e0b';
  const speedRatio = Math.max(0, Math.min(1, v.speed / Math.max(1, v.desiredSpeed)));
  if (speedRatio < 0.2) return '#94a3b8';
  if (speedRatio < 0.55) return '#60a5fa';
  return '#22d3ee';
}

function pedestrianColor(p: Pedestrian): string {
  if (p.delayedVehicle) return '#f59e0b';
  if (
    p.crossedBehindVehicle ||
    p.crossingStyle === 'setback-behind' ||
    p.crossingStyle === 'opportunistic-behind-car'
  ) {
    return '#10b981';
  }
  if (p.crossingStyle === 'opportunistic-midblock') return '#f43f5e';
  if (p.phase === 'waiting-refuge') return '#34d399';
  return '#a5b4fc';
}

export function drawSightlineCones(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  vehicles: readonly Vehicle[],
  geom: IntersectionGeometry
): void {
  const coneLenPx = vp.toLen(Math.min(geom.sightlineDistance, 22));
  for (const v of vehicles) {
    const angle = Math.atan2(v.heading.y, v.heading.x);
    ctx.fillStyle = v.yieldingToPed
      ? 'rgba(245, 158, 11, 0.14)'
      : 'rgba(56, 189, 248, 0.08)';
    ctx.beginPath();
    ctx.moveTo(vp.toX(v.pos.x), vp.toY(v.pos.y));
    ctx.arc(vp.toX(v.pos.x), vp.toY(v.pos.y), coneLenPx, angle - 0.22, angle + 0.22);
    ctx.closePath();
    ctx.fill();
  }
}

export function drawVehicles(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  vehicles: readonly Vehicle[]
): void {
  for (const v of vehicles) {
    ctx.save();
    ctx.translate(vp.toX(v.pos.x), vp.toY(v.pos.y));
    ctx.rotate(Math.atan2(v.heading.y, v.heading.x));

    const lPx = vp.toLen(v.length);
    const wPx = vp.toLen(v.width);

    if (v.yieldingToPed) {
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-lPx / 2 - 2.5, -wPx / 2 - 2.5, lPx + 5, wPx + 5, 5);
      ctx.stroke();
    }

    // Chassis
    ctx.fillStyle = vehicleBodyColor(v);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(-lPx / 2, -wPx / 2, lPx, wPx, Math.max(2, vp.toLen(0.42)));
    ctx.fill();
    ctx.stroke();

    // Windshield & headlights
    ctx.fillStyle = 'rgba(15, 23, 42, 0.65)';
    ctx.fillRect(lPx * 0.08, -wPx * 0.34, lPx * 0.22, wPx * 0.68);
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(lPx / 2 - 2, -wPx * 0.36, 2, wPx * 0.2);
    ctx.fillRect(lPx / 2 - 2, wPx * 0.16, 2, wPx * 0.2);

    // Glowing brake lights when decelerating or stopped
    if (v.accel < -0.45 || v.speed < 0.25) {
      ctx.fillStyle = '#f43f5e';
      ctx.fillRect(-lPx / 2, -wPx * 0.38, 2.5, wPx * 0.24);
      ctx.fillRect(-lPx / 2, wPx * 0.14, 2.5, wPx * 0.24);
    }

    ctx.restore();
  }
}

export function drawPedestrians(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  pedestrians: readonly Pedestrian[],
  showForces: boolean
): void {
  for (const p of pedestrians) {
    const px = vp.toX(p.pos.x);
    const py = vp.toY(p.pos.y);
    const rPx = Math.max(3.2, vp.toLen(p.radius * 1.45));

    if (showForces) {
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

    ctx.fillStyle = pedestrianColor(p);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(px, py, rPx, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Subtle velocity heading tick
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
}

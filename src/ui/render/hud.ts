import type { VisualEvent } from '../../sim/types';
import type { Viewport } from './viewport';

function badgePalette(kind: VisualEvent['kind']): { bg: string; fg: string } {
  if (kind === 'near-miss') return { bg: 'rgba(244, 63, 94, 0.92)', fg: '#fff1f2' };
  if (kind === 'hard-brake' || kind === 'front-yield') {
    return { bg: 'rgba(245, 158, 11, 0.9)', fg: '#451a03' };
  }
  return { bg: 'rgba(16, 185, 129, 0.9)', fg: '#022c22' };
}

export function drawEventBadges(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  events: readonly VisualEvent[],
  simTime: number
): void {
  ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';

  for (const ev of events) {
    const age = simTime - ev.time;
    const alpha = Math.max(0, 1 - age / 2.4);
    const ex = vp.toX(ev.pos.x);
    const ey = vp.toY(ev.pos.y) - 10 - age * 9;
    const { bg, fg } = badgePalette(ev.kind);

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

export function drawTitleOverlay(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  title: string,
  subtitle?: string
): void {
  ctx.fillStyle = 'rgba(11, 15, 23, 0.82)';
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(10, 10, Math.min(vp.cssW - 20, 270), subtitle ? 44 : 28, 7);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = '600 12px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(title, 20, 28);

  if (subtitle) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 10.5px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(subtitle, 20, 44);
  }
}

export function drawScaleAndClock(
  ctx: CanvasRenderingContext2D,
  vp: Viewport,
  simTime: number
): void {
  const scalePx = vp.toLen(10); // 10-meter metric scale bar

  ctx.fillStyle = 'rgba(11, 15, 23, 0.72)';
  ctx.beginPath();
  ctx.roundRect(10, vp.cssH - 32, scalePx + 42, 22, 5);
  ctx.fill();

  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(18, vp.cssH - 21);
  ctx.lineTo(18 + scalePx, vp.cssH - 21);
  ctx.stroke();

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '500 10px ui-monospace, SFMono-Regular, monospace';
  ctx.textAlign = 'left';
  ctx.fillText('10m', 24 + scalePx, vp.cssH - 18);

  ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
  ctx.font = '600 10px ui-monospace, SFMono-Regular, monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`t = ${simTime.toFixed(1)}s`, vp.cssW - 14, vp.cssH - 16);
}

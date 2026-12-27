export interface Viewport {
  cssW: number;
  cssH: number;
  pxPerMeter: number;
  /** World X (meters, +East) -> canvas pixel X */
  toX: (metersX: number) => number;
  /** World Y (meters, +South) -> canvas pixel Y */
  toY: (metersY: number) => number;
  /** World length (meters) -> canvas pixels */
  toLen: (meters: number) => number;
}

const VIEW_HALF_METERS = 39; // Visible metric window (-39m .. +39m) centered on intersection

/**
 * Syncs backing canvas resolution to devicePixelRatio (capped at 2x) and
 * returns a metric-to-pixel Viewport helper with the context pre-scaled.
 */
export function prepareCanvasViewport(
  canvas: HTMLCanvasElement
): { ctx: CanvasRenderingContext2D; vp: Viewport } | null {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(240, Math.floor(rect.width));
  const cssH = Math.max(240, Math.floor(rect.height));

  const targetW = Math.floor(cssW * dpr);
  const targetH = Math.floor(cssH * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.save();
  ctx.scale(dpr, dpr);

  const pxPerMeter = Math.min(cssW, cssH) / (VIEW_HALF_METERS * 2);
  const cx = cssW / 2;
  const cy = cssH / 2;

  return {
    ctx,
    vp: {
      cssW,
      cssH,
      pxPerMeter,
      toX: (mx) => cx + mx * pxPerMeter,
      toY: (my) => cy + my * pxPerMeter,
      toLen: (m) => m * pxPerMeter,
    },
  };
}

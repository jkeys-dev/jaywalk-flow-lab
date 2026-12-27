import type { TrafficSimulation } from '../sim/engine';
import { drawPedestrians, drawSightlineCones, drawVehicles } from './render/agents';
import { drawEventBadges, drawScaleAndClock, drawTitleOverlay } from './render/hud';
import {
  drawBackgroundGrid,
  drawLaneDividers,
  drawParkedCarSilhouettes,
  drawRoadAndSidewalks,
} from './render/roadway';
import {
  drawChannelingBarriers,
  drawCrosswalks,
  drawCurbBulbOuts,
  drawIntersectionControls,
  drawRefugeIslands,
} from './render/streetscape';
import { prepareCanvasViewport } from './render/viewport';

export interface RenderOptions {
  showForces: boolean;
  showSightlines: boolean;
  showBadges: boolean;
  title?: string;
  subtitle?: string;
}

/**
 * Renders the simulation from ground up to HUD in explicit painter's order.
 */
export function renderSimulation(
  canvas: HTMLCanvasElement,
  sim: TrafficSimulation,
  opts: RenderOptions
): void {
  const prepared = prepareCanvasViewport(canvas);
  if (!prepared) return;
  const { ctx, vp } = prepared;
  const { geometry, config } = sim;

  // 1. Static roadway base
  drawBackgroundGrid(ctx, vp);
  drawRoadAndSidewalks(ctx, vp, geometry);
  drawParkedCarSilhouettes(ctx, vp, geometry, config);
  drawLaneDividers(ctx, vp, geometry);

  // 2. Parametric streetscape modifications & controls
  drawCurbBulbOuts(ctx, vp, geometry);
  drawCrosswalks(ctx, vp, geometry);
  drawRefugeIslands(ctx, vp, geometry);
  drawIntersectionControls(ctx, vp, geometry, config, sim.simTime);
  drawChannelingBarriers(ctx, vp, geometry);

  // 3. Dynamic agents (IDM vehicles + SFM pedestrians)
  if (opts.showSightlines) drawSightlineCones(ctx, vp, sim.vehicles, geometry);
  drawVehicles(ctx, vp, sim.vehicles);
  drawPedestrians(ctx, vp, sim.pedestrians, opts.showForces);

  // 4. Floating event badges & HUD
  if (opts.showBadges) drawEventBadges(ctx, vp, sim.recentEvents, sim.simTime);
  if (opts.title) drawTitleOverlay(ctx, vp, opts.title, opts.subtitle);
  drawScaleAndClock(ctx, vp, sim.simTime);

  ctx.restore();
}

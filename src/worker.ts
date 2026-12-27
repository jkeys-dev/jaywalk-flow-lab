import { runHeadlessEpisode } from './sim/engine';
import {
  DEFAULT_DEMAND,
  DEFAULT_OBJECTIVE_WEIGHTS,
  ENVIRONMENT_PRESETS,
} from './sim/presets';
import type { DemandConfig, EnvironmentConfig, ObjectiveWeights } from './sim/types';

export interface Env {
  ASSETS: {
    fetch(request: Request | string | URL): Promise<Response>;
  };
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'no-store',
    },
  });
}

function clamp(n: unknown, fallback: number, min: number, max: number): number {
  const num = typeof n === 'number' && Number.isFinite(n) ? n : fallback;
  return Math.max(min, Math.min(max, num));
}

function sanitizeConfig(raw: Partial<EnvironmentConfig> | undefined): EnvironmentConfig {
  const base = ENVIRONMENT_PRESETS[0]!.config;
  const channeling =
    raw?.jaywalkChanneling === 'none' ||
    raw?.jaywalkChanneling === 'corner-barriers' ||
    raw?.jaywalkChanneling === 'behind-car-chicanes' ||
    raw?.jaywalkChanneling === 'porous-midblock'
      ? raw.jaywalkChanneling
      : base.jaywalkChanneling;

  const control =
    raw?.intersectionControl === 'four-way-stop' ||
    raw?.intersectionControl === 'all-way-yield' ||
    raw?.intersectionControl === 'mini-roundabout' ||
    raw?.intersectionControl === 'smart-signal'
      ? raw.intersectionControl
      : base.intersectionControl;

  return {
    crosswalkOffsetMeters: clamp(raw?.crosswalkOffsetMeters, base.crosswalkOffsetMeters, 0, 18),
    stopLineAdvanceMeters: clamp(raw?.stopLineAdvanceMeters, base.stopLineAdvanceMeters, 0, 6),
    curbExtensionMeters: clamp(raw?.curbExtensionMeters, base.curbExtensionMeters, 0, 2.4),
    refugeIslandWidthMeters: clamp(
      raw?.refugeIslandWidthMeters,
      base.refugeIslandWidthMeters,
      0,
      2.4
    ),
    jaywalkChanneling: channeling,
    jaywalkPermissiveness: clamp(raw?.jaywalkPermissiveness, base.jaywalkPermissiveness, 0, 1),
    behindCarAwareness: clamp(raw?.behindCarAwareness, base.behindCarAwareness, 0, 1),
    speedCalmingFactor: clamp(raw?.speedCalmingFactor, base.speedCalmingFactor, 0.65, 1),
    intersectionControl: control,
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS' && url.pathname.startsWith('/api/')) {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        },
      });
    }

    if (url.pathname === '/api/health') {
      return json({
        ok: true,
        service: 'traffic-flow-sim',
        models: ['IDM (Treiber et al. 2000)', 'SFM (Helbing & Molnar 1995)'],
        prng: 'Mulberry32 (CRN)',
      });
    }

    if (url.pathname === '/api/presets' && request.method === 'GET') {
      return json({
        presets: ENVIRONMENT_PRESETS,
        defaultDemand: DEFAULT_DEMAND,
        defaultWeights: DEFAULT_OBJECTIVE_WEIGHTS,
      });
    }

    if (url.pathname === '/api/benchmark' && request.method === 'POST') {
      try {
        const body = (await request.json()) as {
          config?: Partial<EnvironmentConfig>;
          demand?: Partial<DemandConfig>;
          weights?: Partial<ObjectiveWeights>;
        };

        const config = sanitizeConfig(body.config);
        const demand: DemandConfig = {
          vehicleRatePerHour: clamp(
            body.demand?.vehicleRatePerHour,
            DEFAULT_DEMAND.vehicleRatePerHour,
            60,
            1800
          ),
          pedestrianRatePerHour: clamp(
            body.demand?.pedestrianRatePerHour,
            DEFAULT_DEMAND.pedestrianRatePerHour,
            0,
            1800
          ),
          seed: Math.floor(clamp(body.demand?.seed, DEFAULT_DEMAND.seed, 1, 2147483647)),
          // Cap duration to 180s on edge endpoint to stay well within Worker CPU budget
          durationSeconds: clamp(
            body.demand?.durationSeconds,
            DEFAULT_DEMAND.durationSeconds,
            15,
            180
          ),
        };
        const weights: ObjectiveWeights = {
          vehicleVelocity: clamp(
            body.weights?.vehicleVelocity,
            DEFAULT_OBJECTIVE_WEIGHTS.vehicleVelocity,
            0,
            5
          ),
          vehicleThroughput: clamp(
            body.weights?.vehicleThroughput,
            DEFAULT_OBJECTIVE_WEIGHTS.vehicleThroughput,
            0,
            5
          ),
          safety: clamp(body.weights?.safety, DEFAULT_OBJECTIVE_WEIGHTS.safety, 0, 5),
          pedestrianDelay: clamp(
            body.weights?.pedestrianDelay,
            DEFAULT_OBJECTIVE_WEIGHTS.pedestrianDelay,
            0,
            5
          ),
        };

        const result = runHeadlessEpisode(config, demand, weights);
        return json(result);
      } catch (err) {
        return json(
          {
            error: 'Invalid benchmark request',
            message: err instanceof Error ? err.message : 'Bad JSON payload',
          },
          400
        );
      }
    }

    return env.ASSETS.fetch(request);
  },
};

import { runHeadlessEpisode } from '../sim/engine';
import {
  DEFAULT_DEMAND,
  DEFAULT_OBJECTIVE_WEIGHTS,
  ENVIRONMENT_PRESETS,
} from '../sim/presets';
import { jsonResponse } from './http';
import { parseBenchmarkPayload } from './validation';

export function handleHealth(): Response {
  return jsonResponse({
    ok: true,
    service: 'traffic-flow-sim',
    models: ['IDM (Treiber et al. 2000)', 'SFM (Helbing & Molnar 1995)'],
    prng: 'Mulberry32 (CRN)',
  });
}

export function handlePresets(): Response {
  return jsonResponse({
    presets: ENVIRONMENT_PRESETS,
    defaultDemand: DEFAULT_DEMAND,
    defaultWeights: DEFAULT_OBJECTIVE_WEIGHTS,
  });
}

export async function handleBenchmark(request: Request): Promise<Response> {
  try {
    const rawBody = await request.json();
    const { config, demand, weights } = parseBenchmarkPayload(rawBody);
    return jsonResponse(runHeadlessEpisode(config, demand, weights));
  } catch (err) {
    return jsonResponse(
      {
        error: 'Invalid benchmark request',
        message: err instanceof Error ? err.message : 'Bad JSON payload',
      },
      400
    );
  }
}

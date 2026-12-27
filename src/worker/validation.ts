import {
  DEFAULT_DEMAND,
  DEFAULT_OBJECTIVE_WEIGHTS,
  ENVIRONMENT_PRESETS,
} from '../sim/presets';
import type {
  DemandConfig,
  EnvironmentConfig,
  IntersectionControl,
  JaywalkChanneling,
  ObjectiveWeights,
} from '../sim/types';

const VALID_CHANNELING = new Set<JaywalkChanneling>([
  'none',
  'corner-barriers',
  'behind-car-chicanes',
  'porous-midblock',
]);

const VALID_CONTROLS = new Set<IntersectionControl>([
  'four-way-stop',
  'all-way-yield',
  'mini-roundabout',
  'smart-signal',
]);

export interface ParsedBenchmarkPayload {
  config: EnvironmentConfig;
  demand: DemandConfig;
  weights: ObjectiveWeights;
}

function clamp(raw: unknown, fallback: number, min: number, max: number): number {
  const num = typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback;
  return Math.max(min, Math.min(max, num));
}

function pickEnum<T extends string>(raw: unknown, valid: ReadonlySet<T>, fallback: T): T {
  return typeof raw === 'string' && valid.has(raw as T) ? (raw as T) : fallback;
}

function sanitizeConfig(raw: Partial<EnvironmentConfig> = {}): EnvironmentConfig {
  const base = ENVIRONMENT_PRESETS[0]!.config;
  return {
    crosswalkOffsetMeters: clamp(raw.crosswalkOffsetMeters, base.crosswalkOffsetMeters, 0, 18),
    stopLineAdvanceMeters: clamp(raw.stopLineAdvanceMeters, base.stopLineAdvanceMeters, 0, 6),
    curbExtensionMeters: clamp(raw.curbExtensionMeters, base.curbExtensionMeters, 0, 2.4),
    refugeIslandWidthMeters: clamp(raw.refugeIslandWidthMeters, base.refugeIslandWidthMeters, 0, 2.4),
    jaywalkChanneling: pickEnum(raw.jaywalkChanneling, VALID_CHANNELING, base.jaywalkChanneling),
    jaywalkPermissiveness: clamp(raw.jaywalkPermissiveness, base.jaywalkPermissiveness, 0, 1),
    behindCarAwareness: clamp(raw.behindCarAwareness, base.behindCarAwareness, 0, 1),
    speedCalmingFactor: clamp(raw.speedCalmingFactor, base.speedCalmingFactor, 0.65, 1),
    intersectionControl: pickEnum(raw.intersectionControl, VALID_CONTROLS, base.intersectionControl),
  };
}

function sanitizeDemand(raw: Partial<DemandConfig> = {}): DemandConfig {
  return {
    vehicleRatePerHour: clamp(raw.vehicleRatePerHour, DEFAULT_DEMAND.vehicleRatePerHour, 60, 1800),
    pedestrianRatePerHour: clamp(raw.pedestrianRatePerHour, DEFAULT_DEMAND.pedestrianRatePerHour, 0, 1800),
    seed: Math.floor(clamp(raw.seed, DEFAULT_DEMAND.seed, 1, 2147483647)),
    // Cap duration at 180s on the edge endpoint to stay well within Worker CPU limits
    durationSeconds: clamp(raw.durationSeconds, DEFAULT_DEMAND.durationSeconds, 15, 180),
  };
}

function sanitizeWeights(raw: Partial<ObjectiveWeights> = {}): ObjectiveWeights {
  return {
    vehicleVelocity: clamp(raw.vehicleVelocity, DEFAULT_OBJECTIVE_WEIGHTS.vehicleVelocity, 0, 5),
    vehicleThroughput: clamp(raw.vehicleThroughput, DEFAULT_OBJECTIVE_WEIGHTS.vehicleThroughput, 0, 5),
    safety: clamp(raw.safety, DEFAULT_OBJECTIVE_WEIGHTS.safety, 0, 5),
    pedestrianDelay: clamp(raw.pedestrianDelay, DEFAULT_OBJECTIVE_WEIGHTS.pedestrianDelay, 0, 5),
  };
}

export function parseBenchmarkPayload(body: unknown): ParsedBenchmarkPayload {
  const obj = (body && typeof body === 'object' ? body : {}) as {
    config?: Partial<EnvironmentConfig>;
    demand?: Partial<DemandConfig>;
    weights?: Partial<ObjectiveWeights>;
  };
  return {
    config: sanitizeConfig(obj.config),
    demand: sanitizeDemand(obj.demand),
    weights: sanitizeWeights(obj.weights),
  };
}

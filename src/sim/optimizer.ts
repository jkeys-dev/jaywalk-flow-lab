import { computeObjectiveScore, runHeadlessEpisode } from './engine';
import { SeededRNG } from './prng';
import { ENVIRONMENT_PRESETS } from './presets';
import type {
  CandidateEvaluation,
  DemandConfig,
  EnvironmentConfig,
  IntersectionControl,
  JaywalkChanneling,
  OptimizationOptions,
  OptimizationProgress,
  SimMetrics,
} from './types';

const CHANNELING_OPTIONS: readonly JaywalkChanneling[] = [
  'none',
  'corner-barriers',
  'behind-car-chicanes',
  'porous-midblock',
];

const CONTROL_OPTIONS: readonly IntersectionControl[] = [
  'four-way-stop',
  'all-way-yield',
  'mini-roundabout',
  'smart-signal',
];

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

/** Averages SimMetrics across K Common Random Number (CRN) evaluation episodes. */
function averageMetrics(list: SimMetrics[]): SimMetrics {
  const n = Math.max(1, list.length);
  const sum = <K extends keyof SimMetrics>(key: K): number =>
    list.reduce((acc, m) => acc + (m[key] as number), 0) / n;

  return {
    simTime: sum('simTime'),
    vehiclesSpawned: sum('vehiclesSpawned'),
    vehiclesCompleted: sum('vehiclesCompleted'),
    pedestriansSpawned: sum('pedestriansSpawned'),
    pedestriansCompleted: sum('pedestriansCompleted'),
    meanVehicleSpeed: sum('meanVehicleSpeed'),
    flowEfficiency: sum('flowEfficiency'),
    meanVehicleDelay: sum('meanVehicleDelay'),
    meanPedCausedVehicleDelay: sum('meanPedCausedVehicleDelay'),
    vehicleThroughputPerHour: sum('vehicleThroughputPerHour'),
    meanPedestrianDelay: sum('meanPedestrianDelay'),
    pedestrianThroughputPerHour: sum('pedestrianThroughputPerHour'),
    nearMissCount: sum('nearMissCount'),
    severeConflictCount: sum('severeConflictCount'),
    collisionCount: sum('collisionCount'),
    hardBrakeCount: sum('hardBrakeCount'),
    minObservedTTC: Math.min(...list.map((m) => m.minObservedTTC)),
    behindCarCrossings: sum('behindCarCrossings'),
    frontDelayCrossings: sum('frontDelayCrossings'),
    behindCarRatio: sum('behindCarRatio'),
    safetyScore: sum('safetyScore'),
  };
}

/** Evaluates a candidate environment across multiple CRN seeds for low-variance comparison. */
export function evaluateCandidateCRN(
  config: EnvironmentConfig,
  options: OptimizationOptions,
  id: number,
  generation: number,
  label?: string
): CandidateEvaluation {
  const metricsList: SimMetrics[] = [];
  for (let k = 0; k < options.seedsPerEval; k++) {
    // Prime stride (7919) generates deterministic, non-overlapping CRN seeds shared by all candidates
    const episodeDemand: DemandConfig = {
      ...options.demand,
      seed: (options.demand.seed + k * 7919) >>> 0,
    };
    const res = runHeadlessEpisode(config, episodeDemand, options.weights);
    metricsList.push(res.metrics);
  }
  const metrics = averageMetrics(metricsList);
  const objectiveScore = computeObjectiveScore(metrics, options.demand, options.weights);
  return {
    id,
    generation,
    label,
    config: { ...config },
    metrics,
    objectiveScore,
    isParetoOptimal: false,
  };
}

function randomGenome(rng: SeededRNG, options: OptimizationOptions): EnvironmentConfig {
  const control = options.lockIntersectionControl
    ? (options.fixedControl ?? 'four-way-stop')
    : rng.pick(CONTROL_OPTIONS);

  return {
    crosswalkOffsetMeters: round2(rng.range(0, 14.5)),
    stopLineAdvanceMeters: round2(rng.range(0, 6.0)),
    curbExtensionMeters: round2(rng.range(0, 2.35)),
    refugeIslandWidthMeters: rng.next() < 0.2 ? 0 : round2(rng.range(0.8, 2.2)),
    jaywalkChanneling: rng.pick(CHANNELING_OPTIONS),
    jaywalkPermissiveness: round2(rng.range(0, 1)),
    behindCarAwareness: round2(rng.range(0, 1)),
    speedCalmingFactor: round2(rng.range(0.74, 1.0)),
    intersectionControl: control,
  };
}

function mutateAndCrossover(
  parentA: EnvironmentConfig,
  parentB: EnvironmentConfig,
  rng: SeededRNG,
  options: OptimizationOptions,
  mutationScale: number
): EnvironmentConfig {
  const pickNum = (a: number, b: number, min: number, max: number, sigma: number) => {
    const base = rng.next() < 0.5 ? a : b;
    const perturbed =
      rng.next() < 0.65 ? base + rng.normal(0, sigma * mutationScale) : base;
    return round2(clamp(perturbed, min, max));
  };

  let refuge = pickNum(
    parentA.refugeIslandWidthMeters,
    parentB.refugeIslandWidthMeters,
    0,
    2.2,
    0.45
  );
  if (refuge < 0.7 && refuge > 0.35) refuge = 0.85;
  else if (refuge <= 0.35) refuge = 0;

  let channeling = rng.next() < 0.5 ? parentA.jaywalkChanneling : parentB.jaywalkChanneling;
  if (rng.next() < 0.22 * mutationScale) {
    channeling = rng.pick(CHANNELING_OPTIONS);
  }

  let control = options.lockIntersectionControl
    ? (options.fixedControl ?? parentA.intersectionControl)
    : rng.next() < 0.5
      ? parentA.intersectionControl
      : parentB.intersectionControl;
  if (!options.lockIntersectionControl && rng.next() < 0.18 * mutationScale) {
    control = rng.pick(CONTROL_OPTIONS);
  }

  return {
    crosswalkOffsetMeters: pickNum(
      parentA.crosswalkOffsetMeters,
      parentB.crosswalkOffsetMeters,
      0,
      15.0,
      2.6
    ),
    stopLineAdvanceMeters: pickNum(
      parentA.stopLineAdvanceMeters,
      parentB.stopLineAdvanceMeters,
      0,
      6.0,
      1.3
    ),
    curbExtensionMeters: pickNum(
      parentA.curbExtensionMeters,
      parentB.curbExtensionMeters,
      0,
      2.35,
      0.55
    ),
    refugeIslandWidthMeters: refuge,
    jaywalkChanneling: channeling,
    jaywalkPermissiveness: pickNum(
      parentA.jaywalkPermissiveness,
      parentB.jaywalkPermissiveness,
      0,
      1.0,
      0.22
    ),
    behindCarAwareness: pickNum(
      parentA.behindCarAwareness,
      parentB.behindCarAwareness,
      0,
      1.0,
      0.22
    ),
    speedCalmingFactor: pickNum(
      parentA.speedCalmingFactor,
      parentB.speedCalmingFactor,
      0.72,
      1.0,
      0.06
    ),
    intersectionControl: control,
  };
}

/**
 * Extracts the non-dominated Pareto frontier maximizing (meanVehicleSpeed, safetyScore).
 */
export function markParetoFrontier(candidates: CandidateEvaluation[]): CandidateEvaluation[] {
  for (const c of candidates) c.isParetoOptimal = false;

  const frontier: CandidateEvaluation[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const a = candidates[i]!;
    let dominated = false;
    for (let j = 0; j < candidates.length; j++) {
      if (i === j) continue;
      const b = candidates[j]!;
      // Candidate a is dominated if another candidate b is >= on both speed and safety, and strictly > on at least one
      const bBetterOrEq =
        b.metrics.meanVehicleSpeed >= a.metrics.meanVehicleSpeed - 1e-6 &&
        b.metrics.safetyScore >= a.metrics.safetyScore - 1e-6;
      const bStrictlyBetter =
        b.metrics.meanVehicleSpeed > a.metrics.meanVehicleSpeed + 1e-5 ||
        b.metrics.safetyScore > a.metrics.safetyScore + 1e-5;
      if (bBetterOrEq && bStrictlyBetter) {
        dominated = true;
        break;
      }
    }
    if (!dominated) {
      a.isParetoOptimal = true;
      frontier.push(a);
    }
  }

  frontier.sort((x, y) => x.metrics.meanVehicleSpeed - y.metrics.meanVehicleSpeed);
  return frontier;
}

/**
 * Seeded Evolutionary Strategy optimizer that discovers optimal physical environment
 * modifications for traffic flow velocity, throughput, safety, and pedestrian delay.
 *
 * Calls `onProgress` after each generation so both UI Web Workers and CLI benchmarks
 * can stream live convergence & Pareto frontier updates.
 */
export function runEnvironmentOptimizer(
  options: OptimizationOptions,
  onProgress?: (progress: OptimizationProgress) => void
): OptimizationProgress {
  const rng = new SeededRNG(options.optimizerSeed);
  const allCandidates: CandidateEvaluation[] = [];
  const generationHistory: OptimizationProgress['generationHistory'] = [];

  let nextId = 1;
  const totalEvaluations = options.populationSize * (options.generations + 1);

  // Generation 0: seed with canonical presets (respecting control lock) + random exploration
  const gen0Configs: Array<{ config: EnvironmentConfig; label?: string }> = [];
  for (const preset of ENVIRONMENT_PRESETS) {
    if (
      options.lockIntersectionControl &&
      preset.config.intersectionControl !== (options.fixedControl ?? 'four-way-stop')
    ) {
      continue;
    }
    gen0Configs.push({ config: { ...preset.config }, label: preset.shortName });
  }
  while (gen0Configs.length < options.populationSize) {
    gen0Configs.push({ config: randomGenome(rng, options) });
  }

  let population: CandidateEvaluation[] = [];
  for (const item of gen0Configs.slice(0, options.populationSize)) {
    const ev = evaluateCandidateCRN(item.config, options, nextId++, 0, item.label);
    population.push(ev);
    allCandidates.push(ev);
  }

  const baselineCandidate =
    population.find((c) => c.label === 'Baseline 4-Way') ?? population[0]!;

  const recordGeneration = (gen: number): OptimizationProgress => {
    population.sort((a, b) => b.objectiveScore - a.objectiveScore);
    const bestOverall = [...allCandidates].sort(
      (a, b) => b.objectiveScore - a.objectiveScore
    )[0]!;
    const meanScore =
      population.reduce((acc, c) => acc + c.objectiveScore, 0) / population.length;

    generationHistory.push({
      generation: gen,
      bestScore: bestOverall.objectiveScore,
      meanScore,
      bestVelocity: bestOverall.metrics.meanVehicleSpeed,
      bestSafety: bestOverall.metrics.safetyScore,
    });

    const paretoFrontier = markParetoFrontier(allCandidates);

    const progress: OptimizationProgress = {
      generation: gen,
      totalGenerations: options.generations,
      evaluationsCompleted: allCandidates.length,
      totalEvaluations,
      bestCandidate: bestOverall,
      baselineCandidate,
      allCandidates: [...allCandidates],
      paretoFrontier,
      generationHistory: [...generationHistory],
    };
    onProgress?.(progress);
    return progress;
  };

  let latestProgress = recordGeneration(0);

  // Generations 1..G: Elitism + tournament crossover + annealing Gaussian mutation
  for (let gen = 1; gen <= options.generations; gen++) {
    population.sort((a, b) => b.objectiveScore - a.objectiveScore);
    const eliteCount = Math.max(2, Math.floor(options.populationSize * 0.25));
    const elites = population.slice(0, eliteCount);
    // Anneal Gaussian mutation step size linearly from 1.0 -> 0.32 for coarse-to-fine search
    const mutationScale = Math.max(0.32, 1 - (gen / (options.generations + 1)) * 0.72);

    const nextGen: CandidateEvaluation[] = [...elites];
    while (nextGen.length < options.populationSize) {
      // Tournament selection (size 3)
      const pickParent = () => {
        const a = rng.pick(population);
        const b = rng.pick(population);
        const c = rng.pick(population);
        return [a, b, c].sort((x, y) => y.objectiveScore - x.objectiveScore)[0]!;
      };

      const childConfig =
        rng.next() < 0.14
          ? randomGenome(rng, options)
          : mutateAndCrossover(
              pickParent().config,
              pickParent().config,
              rng,
              options,
              mutationScale
            );

      const ev = evaluateCandidateCRN(childConfig, options, nextId++, gen);
      nextGen.push(ev);
      allCandidates.push(ev);
    }

    population = nextGen;
    latestProgress = recordGeneration(gen);
  }

  return latestProgress;
}

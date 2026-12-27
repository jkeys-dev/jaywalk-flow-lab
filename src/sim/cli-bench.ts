import { runHeadlessEpisode } from './engine';
import { runEnvironmentOptimizer } from './optimizer';
import {
  DEFAULT_DEMAND,
  DEFAULT_OBJECTIVE_WEIGHTS,
  ENVIRONMENT_PRESETS,
} from './presets';

console.log('=== Preset Benchmark (seed=42, 120s, 680 veh/hr, 520 ped/hr) ===\n');
for (const preset of ENVIRONMENT_PRESETS) {
  const res = runHeadlessEpisode(preset.config, DEFAULT_DEMAND, DEFAULT_OBJECTIVE_WEIGHTS);
  const m = res.metrics;
  console.log(
    `${preset.shortName.padEnd(22)} | Score: ${res.objectiveScore.toFixed(1).padStart(5)} | ` +
      `VehVel: ${m.meanVehicleSpeed.toFixed(2)} m/s | ` +
      `PedDelayOnCar: ${m.meanPedCausedVehicleDelay.toFixed(2)}s | ` +
      `PedWait: ${m.meanPedestrianDelay.toFixed(2)}s | ` +
      `Safety: ${m.safetyScore.toFixed(1).padStart(5)} | ` +
      `NearMiss: ${m.nearMissCount} | RearPass: ${(m.behindCarRatio * 100).toFixed(0)}%`
  );
}

console.log('\n=== Running 4-Way Stop Environment Optimizer (4 gens x 12 pop, 2 CRN seeds) ===');
const opt = runEnvironmentOptimizer({
  demand: { ...DEFAULT_DEMAND, durationSeconds: 90 },
  weights: DEFAULT_OBJECTIVE_WEIGHTS,
  populationSize: 12,
  generations: 4,
  seedsPerEval: 2,
  lockIntersectionControl: true,
  fixedControl: 'four-way-stop',
  optimizerSeed: 2026,
});

console.log(
  `Baseline Score: ${opt.baselineCandidate.objectiveScore.toFixed(2)} (Vel ${opt.baselineCandidate.metrics.meanVehicleSpeed.toFixed(2)} m/s, Safety ${opt.baselineCandidate.metrics.safetyScore.toFixed(1)})`
);
console.log(
  `Best Found:     ${opt.bestCandidate.objectiveScore.toFixed(2)} (Vel ${opt.bestCandidate.metrics.meanVehicleSpeed.toFixed(2)} m/s, Safety ${opt.bestCandidate.metrics.safetyScore.toFixed(1)})`
);
console.log('Optimal Config:', JSON.stringify(opt.bestCandidate.config, null, 2));

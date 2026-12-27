import { describe, expect, it } from 'vitest';
import { runHeadlessEpisode, SIM_DT, TrafficSimulation } from '../engine';
import { computeIDMAcceleration } from '../idm';
import { runEnvironmentOptimizer } from '../optimizer';
import {
  DEFAULT_DEMAND,
  DEFAULT_OBJECTIVE_WEIGHTS,
  ENVIRONMENT_PRESETS,
  getPresetById,
} from '../presets';
import type { DemandConfig } from '../types';

describe('Traffic & Pedestrian Microscopic Simulation Engine', () => {
  it('IDM produces zero acceleration at desired free-flow speed and strong braking for close stationary obstacle', () => {
    const aFree = computeIDMAcceleration(13.4, 13.4, null, 0);
    expect(Math.abs(aFree)).toBeLessThan(1e-6);

    const aBrake = computeIDMAcceleration(10.0, 13.4, 4.0, 10.0);
    expect(aBrake).toBeLessThan(-3.0);
  });

  it('is 100% bit-for-bit deterministic for identical seed and config', () => {
    const cfg = getPresetById('safe-jaywalk-engineered').config;
    const demand: DemandConfig = { ...DEFAULT_DEMAND, durationSeconds: 60, seed: 1337 };
    const r1 = runHeadlessEpisode(cfg, demand, DEFAULT_OBJECTIVE_WEIGHTS);
    const r2 = runHeadlessEpisode(cfg, demand, DEFAULT_OBJECTIVE_WEIGHTS);

    expect(r1.metrics).toEqual(r2.metrics);
    expect(r1.objectiveScore).toEqual(r2.objectiveScore);
  });

  it('validates the core insight: single car at 4-way stop suffers less delay when pedestrian crosses behind car vs in front at crosswalk', () => {
    const zeroDemand: DemandConfig = {
      vehicleRatePerHour: 0,
      pedestrianRatePerHour: 0,
      seed: 1,
      durationSeconds: 30,
    };

    // Scenario A: Traditional 4-way stop — car arrives at stop bar just as pedestrian steps into front crosswalk
    const baselineCfg = getPresetById('baseline-4way').config;
    const simFront = new TrafficSimulation(baselineCfg, zeroDemand);
    const carFront = simFront.spawnVehicleManual('E', 22, 10.0);
    simFront.spawnPedestrianManual('E', 1, simFront.geometry.crosswalkDist, simFront.geometry.crosswalkDist, 1.3);

    // Scenario B: Set-back crossing (same speed limit) — car pulls past setback zone to stop bar; pedestrian crosses behind car
    const setbackCfg = {
      ...getPresetById('safe-jaywalk-engineered').config,
      speedCalmingFactor: 1.0,
    };
    const simBehind = new TrafficSimulation(setbackCfg, zeroDemand);
    const carBehind = simBehind.spawnVehicleManual('E', 22, 10.0);
    simBehind.spawnPedestrianManual('E', 1, simBehind.geometry.crosswalkDist, simBehind.geometry.crosswalkDist, 1.3);

    let frontFinishTime = 30;
    let behindFinishTime = 30;
    for (let s = 0; s < 600; s++) {
      simFront.step(SIM_DT, false);
      simBehind.step(SIM_DT, false);
      if (carFront.completed && frontFinishTime === 30) frontFinishTime = simFront.simTime;
      if (carBehind.completed && behindFinishTime === 30) behindFinishTime = simBehind.simTime;
    }

    // Car in front-crosswalk scenario must experience significant pedestrian delay;
    // car in behind-car scenario clears faster with near-zero pedestrian delay.
    expect(carFront.pedestrianDelayTime).toBeGreaterThan(1.5);
    expect(carBehind.pedestrianDelayTime).toBeLessThan(carFront.pedestrianDelayTime * 0.4);
    expect(behindFinishTime).toBeLessThan(frontFinishTime);
  });

  it('engineered safe-jaywalk streetscape outperforms baseline 4-way stop in vehicle velocity, ped-caused delay, and objective score across CRN seeds', () => {
    const seeds = [42, 101, 202];
    let baseVel = 0;
    let engVel = 0;
    let basePedCarDelay = 0;
    let engPedCarDelay = 0;
    let baseScore = 0;
    let engScore = 0;
    let engSafety = 0;

    for (const seed of seeds) {
      const demand: DemandConfig = { ...DEFAULT_DEMAND, seed, durationSeconds: 120 };
      const baseline = runHeadlessEpisode(
        getPresetById('baseline-4way').config,
        demand,
        DEFAULT_OBJECTIVE_WEIGHTS
      );
      const engineered = runHeadlessEpisode(
        getPresetById('safe-jaywalk-engineered').config,
        demand,
        DEFAULT_OBJECTIVE_WEIGHTS
      );
      baseVel += baseline.metrics.meanVehicleSpeed / seeds.length;
      engVel += engineered.metrics.meanVehicleSpeed / seeds.length;
      basePedCarDelay += baseline.metrics.meanPedCausedVehicleDelay / seeds.length;
      engPedCarDelay += engineered.metrics.meanPedCausedVehicleDelay / seeds.length;
      baseScore += baseline.objectiveScore / seeds.length;
      engScore += engineered.objectiveScore / seeds.length;
      engSafety += engineered.metrics.safetyScore / seeds.length;
    }

    expect(engVel).toBeGreaterThan(baseVel);
    expect(engPedCarDelay).toBeLessThan(basePedCarDelay);
    expect(engSafety).toBeGreaterThanOrEqual(85);
    expect(engScore).toBeGreaterThan(baseScore);
  });

  it('evolutionary optimizer improves composite objective score over standard 4-way stop baseline', () => {
    const result = runEnvironmentOptimizer({
      demand: {
        vehicleRatePerHour: 680,
        pedestrianRatePerHour: 520,
        seed: 77,
        durationSeconds: 75,
      },
      weights: DEFAULT_OBJECTIVE_WEIGHTS,
      populationSize: 10,
      generations: 3,
      seedsPerEval: 2,
      lockIntersectionControl: true,
      fixedControl: 'four-way-stop',
      optimizerSeed: 99,
    });

    expect(result.bestCandidate.objectiveScore).toBeGreaterThan(
      result.baselineCandidate.objectiveScore
    );
    expect(result.paretoFrontier.length).toBeGreaterThan(0);
  });

  it('never deadlocks over a 300-second horizon across all streetscape presets (regression for SFM trapped-pedestrian gridlock)', () => {
    for (const preset of ENVIRONMENT_PRESETS) {
      const sim = new TrafficSimulation(preset.config, DEFAULT_DEMAND);
      let completedAt150s = 0;

      for (let step = 0; step < 6000; step++) {
        sim.step(SIM_DT, true);
        if (step === 2999) {
          completedAt150s = sim.getMetrics().vehiclesCompleted;
        }
      }

      const finalMetrics = sim.getMetrics();
      const secondHalfThroughput = finalMetrics.vehiclesCompleted - completedAt150s;
      const stuckInRoad = sim.pedestrians.filter(
        (p) =>
          (p.phase === 'crossing-stage1' || p.phase === 'crossing-stage2') &&
          sim.simTime - p.spawnTime > 30
      );

      expect(secondHalfThroughput).toBeGreaterThan(15);
      expect(finalMetrics.meanVehicleSpeed).toBeGreaterThan(3.0);
      expect(stuckInRoad.length).toBe(0);
    }
  });
});

import {
  BASE_FREE_FLOW_SPEED,
  buildIntersectionGeometry,
  getEffectiveCurbHalfWidth,
  longitudinalProgress,
} from './geometry';
import {
  DEFAULT_IDM_PARAMS,
  evaluateVehicleAcceleration,
  getSpawnPositionForDirection,
  updateVehicleStopState,
} from './idm';
import { SeededRNG } from './prng';
import {
  armLocalToWorld,
  computePedestrianSFMAcceleration,
  DEFAULT_SFM_PARAMS,
  updatePedestrianDecision,
} from './sfm';
import type {
  DemandConfig,
  Direction,
  EnvironmentConfig,
  EpisodeResult,
  IDMParams,
  IntersectionGeometry,
  ObjectiveWeights,
  Pedestrian,
  PedestrianCrossingStyle,
  SFMParams,
  SimMetrics,
  Vehicle,
  VisualEvent,
} from './types';

export const SIM_DT = 0.05; // 20 Hz synchronous fixed timestep
const DIRECTIONS: readonly Direction[] = ['E', 'W', 'N', 'S'];

/**
 * Deterministic, synchronous double-buffered microscopic traffic + pedestrian simulation engine.
 * Combines Treiber-Hennecke-Helbing (2000) IDM for vehicles with Helbing-Molnar (1995) SFM
 * and TTC gap-acceptance for pedestrians.
 */
export class TrafficSimulation {
  readonly config: EnvironmentConfig;
  readonly demand: DemandConfig;
  readonly geometry: IntersectionGeometry;
  readonly idmParams: IDMParams;
  readonly sfmParams: SFMParams;

  simTime = 0;
  vehicles: Vehicle[] = [];
  pedestrians: Pedestrian[] = [];
  recentEvents: VisualEvent[] = [];

  private nextAgentId = 1;
  private nextEventId = 1;

  // Independent RNG streams guarantee Common Random Numbers (CRN) across environments
  private vehSpawnRng: SeededRNG;
  private pedSpawnRng: SeededRNG;
  private behaviorRng: SeededRNG;
  private nextVehSpawnTime = 0;
  private nextPedSpawnTime = 0;

  // Accumulated telemetry
  private vehiclesSpawned = 0;
  private vehiclesCompleted = 0;
  private pedestriansSpawned = 0;
  private pedestriansCompleted = 0;

  private speedSampleSum = 0;
  private speedSampleCount = 0;
  private completedVehicleDelaySum = 0;
  private completedPedCausedDelaySum = 0;
  private completedPedDelaySum = 0;

  private nearMissCount = 0;
  private severeConflictCount = 0;
  private collisionCount = 0;
  private hardBrakeCount = 0;
  private minObservedTTC = 10;

  private behindCarCrossings = 0;
  private frontDelayCrossings = 0;

  constructor(
    config: EnvironmentConfig,
    demand: DemandConfig,
    idmParams: IDMParams = DEFAULT_IDM_PARAMS,
    sfmParams: SFMParams = DEFAULT_SFM_PARAMS
  ) {
    this.config = { ...config };
    this.demand = { ...demand };
    this.geometry = buildIntersectionGeometry(this.config);
    this.idmParams = { ...idmParams };
    this.sfmParams = { ...sfmParams };

    // Split one seed into 3 uncorrelated streams via Murmur/golden-ratio XOR salts (CRN)
    const seed = demand.seed >>> 0;
    this.vehSpawnRng = new SeededRNG(seed ^ 0x9e3779b9);
    this.pedSpawnRng = new SeededRNG(seed ^ 0x85ebca6b);
    this.behaviorRng = new SeededRNG(seed ^ 0xc2b2ae35);

    this.nextVehSpawnTime = this.sampleNextVehicleInterval() * 0.4;
    this.nextPedSpawnTime = this.sampleNextPedestrianInterval() * 0.35;
  }

  private sampleNextVehicleInterval(): number {
    const ratePerSec = this.demand.vehicleRatePerHour / 3600;
    if (ratePerSec <= 0) return Infinity;
    return Math.max(0.35, this.vehSpawnRng.exponential(ratePerSec));
  }

  private sampleNextPedestrianInterval(): number {
    const ratePerSec = this.demand.pedestrianRatePerHour / 3600;
    if (ratePerSec <= 0) return Infinity;
    return Math.max(0.25, this.pedSpawnRng.exponential(ratePerSec));
  }

  /**
   * Inject a specific vehicle directly (used by unit tests & single-car micro-scenarios).
   */
  spawnVehicleManual(dir: Direction, distFromOrigin: number, initialSpeed?: number): Vehicle {
    const { heading } = getSpawnPositionForDirection(dir, this.geometry);
    const r = { x: -heading.y, y: heading.x };
    const v0 = this.idmParams.desiredSpeed * this.config.speedCalmingFactor;
    const speed = initialSpeed ?? v0 * 0.85;
    const veh: Vehicle = {
      id: this.nextAgentId++,
      dir,
      pos: {
        x: -heading.x * distFromOrigin + r.x * this.geometry.laneOffset,
        y: -heading.y * distFromOrigin + r.y * this.geometry.laneOffset,
      },
      vel: { x: heading.x * speed, y: heading.y * speed },
      speed,
      accel: 0,
      heading,
      length: this.idmParams.length,
      width: this.idmParams.width,
      desiredSpeed: v0,
      spawnTime: this.simTime,
      distanceTraveled: 0,
      pedestrianDelayTime: 0,
      controlDelayTime: 0,
      yieldingToPed: false,
      stopState: 'approaching',
      stopArrivalTime: null,
      stopDwellTime: 0,
      hardBrakeCooldown: 0,
      completed: false,
    };
    this.vehicles.push(veh);
    this.vehiclesSpawned++;
    return veh;
  }

  /**
   * Inject a specific pedestrian directly (used by unit tests & micro-scenarios).
   */
  spawnPedestrianManual(
    arm: Direction,
    startSide: 1 | -1,
    startArmDist: number,
    targetCrossCoord?: number,
    desiredSpeed?: number
  ): Pedestrian {
    const geom = this.geometry;
    const effCurb = getEffectiveCurbHalfWidth(startArmDist, geom);
    const startPos = armLocalToWorld(startArmDist, startSide * (effCurb + 2.2), arm);
    const crossCoord = targetCrossCoord ?? geom.crosswalkDist;
    const exitTarget = armLocalToWorld(
      Math.max(geom.boxHalfWidth + 1.5, startArmDist - 2.0),
      -startSide * (geom.curbHalfWidth + 4.8),
      arm
    );
    const speed = desiredSpeed ?? this.sfmParams.meanDesiredSpeed;
    const idealDist = Math.hypot(exitTarget.x - startPos.x, exitTarget.y - startPos.y);

    const ped: Pedestrian = {
      id: this.nextAgentId++,
      arm,
      startSide,
      pos: startPos,
      vel: { x: 0, y: 0 },
      force: { x: 0, y: 0 },
      radius: this.sfmParams.radius,
      desiredSpeed: speed,
      spawnTime: this.simTime,
      targetCrossCoord: crossCoord,
      exitTarget,
      phase: 'approaching-curb',
      crossingStyle: geom.crosswalkBehindStopLine ? 'setback-behind' : 'marked-front',
      crossedBehindVehicle: false,
      delayedVehicle: false,
      waitTime: 0,
      idealWalkTime: idealDist / speed,
      conflictCooldown: 0,
      completed: false,
    };
    this.pedestrians.push(ped);
    this.pedestriansSpawned++;
    return ped;
  }

  private trySpawnPoissonVehicle(): void {
    const dir = this.vehSpawnRng.pick(DIRECTIONS);
    const { pos, heading } = getSpawnPositionForDirection(dir, this.geometry);

    // Ensure safe entry headway from the last vehicle spawned on this lane
    for (const v of this.vehicles) {
      if (v.completed || v.dir !== dir) continue;
      const dist = Math.hypot(v.pos.x - pos.x, v.pos.y - pos.y);
      if (dist < this.idmParams.length + 4.5) {
        return; // Defer spawn if lane entrance is occupied
      }
    }

    const v0 = this.idmParams.desiredSpeed * this.config.speedCalmingFactor;
    const initSpeed = v0 * 0.82;
    this.vehicles.push({
      id: this.nextAgentId++,
      dir,
      pos,
      vel: { x: heading.x * initSpeed, y: heading.y * initSpeed },
      speed: initSpeed,
      accel: 0,
      heading,
      length: this.idmParams.length,
      width: this.idmParams.width,
      desiredSpeed: v0,
      spawnTime: this.simTime,
      distanceTraveled: 0,
      pedestrianDelayTime: 0,
      controlDelayTime: 0,
      yieldingToPed: false,
      stopState: 'approaching',
      stopArrivalTime: null,
      stopDwellTime: 0,
      hardBrakeCooldown: 0,
      completed: false,
    });
    this.vehiclesSpawned++;
  }

  private trySpawnPoissonPedestrian(): void {
    const geom = this.geometry;
    const arm = this.pedSpawnRng.pick(DIRECTIONS);
    const startSide: 1 | -1 = this.pedSpawnRng.next() < 0.5 ? 1 : -1;
    const desiredSpeed = Math.max(
      0.85,
      Math.min(
        1.95,
        this.pedSpawnRng.normal(
          this.sfmParams.meanDesiredSpeed,
          this.sfmParams.speedStdDev
        )
      )
    );
    // Pedestrians originate along the sidewalk between the corner and 20m upstream
    const originOffset = this.pedSpawnRng.range(1.6, 18.5);
    const startArmDist = geom.boxHalfWidth + originOffset;

    // Choose initial crossing coordinate based on physical geometry & permissiveness
    let targetCrossCoord = geom.crosswalkDist;
    let crossingStyle: PedestrianCrossingStyle = geom.crosswalkBehindStopLine
      ? 'setback-behind'
      : 'marked-front';

    if (
      this.config.jaywalkChanneling === 'porous-midblock' ||
      (this.config.jaywalkChanneling === 'none' && this.config.jaywalkPermissiveness > 0.2)
    ) {
      const jaywalkRoll = this.behaviorRng.next();
      if (jaywalkRoll < this.config.jaywalkPermissiveness) {
        if (this.config.behindCarAwareness >= 0.5) {
          // Guided safe jaywalk: target rear-of-first-car pocket
          targetCrossCoord = geom.stopLineDist + this.behaviorRng.range(5.4, 9.2);
          crossingStyle = 'opportunistic-behind-car';
        } else {
          // Unmodified / direct mid-block shortcut from wherever the pedestrian originated
          targetCrossCoord = Math.max(
            geom.boxHalfWidth + 1.8,
            Math.min(geom.stopLineDist + 16.0, startArmDist + this.behaviorRng.range(-2.0, 2.0))
          );
          crossingStyle = 'opportunistic-midblock';
        }
      }
    }

    const startPos = armLocalToWorld(
      startArmDist,
      startSide * (geom.curbHalfWidth + 2.8),
      arm
    );
    const exitTarget = armLocalToWorld(
      Math.max(geom.boxHalfWidth + 1.5, startArmDist + this.behaviorRng.range(-2.5, 2.5)),
      -startSide * (geom.curbHalfWidth + 5.2),
      arm
    );

    const idealDist = Math.hypot(exitTarget.x - startPos.x, exitTarget.y - startPos.y);

    this.pedestrians.push({
      id: this.nextAgentId++,
      arm,
      startSide,
      pos: startPos,
      vel: { x: 0, y: 0 },
      force: { x: 0, y: 0 },
      radius: this.sfmParams.radius,
      desiredSpeed,
      spawnTime: this.simTime,
      targetCrossCoord,
      exitTarget,
      phase: 'approaching-curb',
      crossingStyle,
      crossedBehindVehicle: false,
      delayedVehicle: false,
      waitTime: 0,
      idealWalkTime: idealDist / desiredSpeed,
      conflictCooldown: 0,
      completed: false,
    });
    this.pedestriansSpawned++;
  }

  private pushEvent(
    kind: VisualEvent['kind'],
    pos: { x: number; y: number },
    label: string
  ): void {
    this.recentEvents.push({
      id: this.nextEventId++,
      kind,
      pos: { ...pos },
      time: this.simTime,
      label,
    });
    if (this.recentEvents.length > 28) {
      this.recentEvents.shift();
    }
  }

  /**
   * Advances simulation by one fixed timestep dt (default 0.05s) using double-buffered
   * synchronous compute-then-apply updates so agent order never biases physics.
   */
  step(dt: number = SIM_DT, enablePoissonSpawns = true): void {
    this.simTime += dt;

    // Expire visual overlay badges older than 2.4s
    while (
      this.recentEvents.length > 0 &&
      this.simTime - this.recentEvents[0]!.time > 2.4
    ) {
      this.recentEvents.shift();
    }

    if (enablePoissonSpawns) {
      while (this.simTime >= this.nextVehSpawnTime) {
        this.trySpawnPoissonVehicle();
        this.nextVehSpawnTime += this.sampleNextVehicleInterval();
      }
      while (this.simTime >= this.nextPedSpawnTime) {
        this.trySpawnPoissonPedestrian();
        this.nextPedSpawnTime += this.sampleNextPedestrianInterval();
      }
    }

    // -----------------------------------------------------------------------
    // PHASE 1: COMPUTE (Read-only snapshot of current positions & velocities)
    // -----------------------------------------------------------------------
    const vehDecisions = this.vehicles.map((v) =>
      evaluateVehicleAcceleration(
        v,
        this.vehicles,
        this.pedestrians,
        this.geometry,
        this.config,
        this.simTime,
        this.idmParams
      )
    );

    const pedAccels = this.pedestrians.map((p) => {
      updatePedestrianDecision(p, this.vehicles, this.geometry, this.config, dt);
      return computePedestrianSFMAcceleration(
        p,
        this.pedestrians,
        this.vehicles,
        this.geometry,
        this.sfmParams
      );
    });

    // -----------------------------------------------------------------------
    // PHASE 2: APPLY (Simultaneous kinematics integration & SSM telemetry)
    // -----------------------------------------------------------------------
    const pedById = new Map<number, Pedestrian>();
    for (const p of this.pedestrians) pedById.set(p.id, p);

    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i]!;
      const dec = vehDecisions[i]!;

      v.accel = dec.accel;
      const wasYielding = v.yieldingToPed;
      v.yieldingToPed = dec.yieldingToPed;

      // Trapezoidal kinematic update: v' = max(0, v + a*dt), x' = x + 0.5*(v + v')*dt
      const nextSpeed = Math.max(0, v.speed + dec.accel * dt);
      const avgSpeed = 0.5 * (v.speed + nextSpeed);
      v.speed = nextSpeed;
      v.vel.x = v.heading.x * nextSpeed;
      v.vel.y = v.heading.y * nextSpeed;
      v.pos.x += v.heading.x * avgSpeed * dt;
      v.pos.y += v.heading.y * avgSpeed * dt;
      v.distanceTraveled += avgSpeed * dt;

      // Record speed sample for flow velocity metric
      this.speedSampleSum += nextSpeed;
      this.speedSampleCount++;

      // Track pedestrian-attributable delay vs general control delay
      if (v.yieldingToPed) {
        const delayFrac = Math.max(0, 1 - nextSpeed / Math.max(1, v.desiredSpeed));
        v.pedestrianDelayTime += dt * delayFrac;
        if (dec.blockingPedId !== null) {
          const blockingPed = pedById.get(dec.blockingPedId);
          if (blockingPed) {
            if (!blockingPed.delayedVehicle && !wasYielding) {
              this.pushEvent('front-yield', blockingPed.pos, 'Car Yield');
            }
            blockingPed.delayedVehicle = true;
          }
        }
      } else if (nextSpeed < v.desiredSpeed * 0.7) {
        v.controlDelayTime += dt * (1 - nextSpeed / Math.max(1, v.desiredSpeed));
      }

      // Hard emergency braking telemetry (a < -4.5 m/s^2 caused by pedestrian/conflict interaction)
      v.hardBrakeCooldown = Math.max(0, v.hardBrakeCooldown - dt);
      if (
        dec.accel < -4.5 &&
        v.speed > 1.5 &&
        v.hardBrakeCooldown <= 0 &&
        (dec.yieldingToPed || dec.minPedGap < 12)
      ) {
        this.hardBrakeCount++;
        v.hardBrakeCooldown = 2.0;
        this.pushEvent('hard-brake', v.pos, 'Hard Brake');
      }

      // TTC near-miss telemetry
      if (dec.minPedTTC < this.minObservedTTC) {
        this.minObservedTTC = dec.minPedTTC;
      }
      if (dec.blockingPedId !== null) {
        const bp = pedById.get(dec.blockingPedId);
        if (bp && bp.conflictCooldown <= 0 && v.speed > 1.8) {
          if (dec.minPedTTC < 0.65 || dec.minPedGap < 0.35) {
            this.severeConflictCount++;
            this.nearMissCount++;
            bp.conflictCooldown = 2.5;
            this.pushEvent('near-miss', bp.pos, `TTC ${dec.minPedTTC.toFixed(1)}s!`);
          } else if (dec.minPedTTC < 1.5) {
            this.nearMissCount++;
            bp.conflictCooldown = 2.2;
            this.pushEvent('near-miss', bp.pos, `TTC ${dec.minPedTTC.toFixed(1)}s`);
          }
        }
      }

      updateVehicleStopState(
        v,
        this.vehicles,
        this.geometry,
        this.config,
        this.simTime,
        dt
      );

      // Check exit boundary
      const prog = longitudinalProgress(v.pos, v.dir);
      if (prog > this.geometry.worldHalfExtent) {
        v.completed = true;
        this.vehiclesCompleted++;
        const actualTime = this.simTime - v.spawnTime;
        const freeFlowTime = (2 * this.geometry.worldHalfExtent) / BASE_FREE_FLOW_SPEED;
        this.completedVehicleDelaySum += Math.max(0, actualTime - freeFlowTime);
        this.completedPedCausedDelaySum += v.pedestrianDelayTime;
      }
    }

    // Apply pedestrian SFM integration + physical collision check
    for (let i = 0; i < this.pedestrians.length; i++) {
      const p = this.pedestrians[i]!;
      const a = pedAccels[i]!;
      p.force = a;
      p.conflictCooldown = Math.max(0, p.conflictCooldown - dt);

      p.vel.x += a.x * dt;
      p.vel.y += a.y * dt;
      const spd = Math.hypot(p.vel.x, p.vel.y);
      const maxWalkSpd = p.desiredSpeed * 1.35;
      if (spd > maxWalkSpd) {
        p.vel.x = (p.vel.x / spd) * maxWalkSpd;
        p.vel.y = (p.vel.y / spd) * maxWalkSpd;
      }

      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;

      // Physical collision check against moving vehicles
      if (p.phase === 'crossing-stage1' || p.phase === 'crossing-stage2') {
        for (const v of this.vehicles) {
          if (v.completed || v.speed < 0.8) continue;
          const relX = p.pos.x - v.pos.x;
          const relY = p.pos.y - v.pos.y;
          const along = relX * v.heading.x + relY * v.heading.y;
          const perp = relX * -v.heading.y + relY * v.heading.x;
          if (
            Math.abs(along) < v.length / 2 + p.radius * 0.7 &&
            Math.abs(perp) < v.width / 2 + p.radius * 0.7
          ) {
            if (p.conflictCooldown <= 0) {
              this.collisionCount++;
              this.severeConflictCount++;
              p.conflictCooldown = 3.0;
              this.pushEvent('near-miss', p.pos, 'COLLISION');
            }
          }
        }
      }

      // Check exit completion
      if (p.phase === 'exiting-sidewalk') {
        const dExit = Math.hypot(p.exitTarget.x - p.pos.x, p.exitTarget.y - p.pos.y);
        if (dExit < 1.2 || this.simTime - p.spawnTime > 75) {
          p.completed = true;
          this.pedestriansCompleted++;
          const actualTime = this.simTime - p.spawnTime;
          this.completedPedDelaySum += Math.max(0, actualTime - p.idealWalkTime);

          if (p.crossedBehindVehicle && !p.delayedVehicle) {
            this.behindCarCrossings++;
            this.pushEvent('rear-pass', p.pos, 'Rear-Pass +0s');
          } else if (p.delayedVehicle) {
            this.frontDelayCrossings++;
          } else if (
            p.crossingStyle === 'setback-behind' ||
            p.crossingStyle === 'opportunistic-behind-car'
          ) {
            this.behindCarCrossings++;
          }
        }
      }
    }

    // Prune completed agents
    if (this.vehicles.some((v) => v.completed)) {
      this.vehicles = this.vehicles.filter((v) => !v.completed);
    }
    if (this.pedestrians.some((p) => p.completed)) {
      this.pedestrians = this.pedestrians.filter((p) => !p.completed);
    }
  }

  /** Computes current aggregated metrics snapshot. */
  getMetrics(): SimMetrics {
    const meanVehicleSpeed =
      this.speedSampleCount > 0
        ? this.speedSampleSum / this.speedSampleCount
        : BASE_FREE_FLOW_SPEED * this.config.speedCalmingFactor;

    const flowEfficiency = meanVehicleSpeed / BASE_FREE_FLOW_SPEED;

    const meanVehicleDelay =
      this.vehiclesCompleted > 0
        ? this.completedVehicleDelaySum / this.vehiclesCompleted
        : 0;

    const meanPedCausedVehicleDelay =
      this.vehiclesCompleted > 0
        ? this.completedPedCausedDelaySum / this.vehiclesCompleted
        : 0;

    const meanPedestrianDelay =
      this.pedestriansCompleted > 0
        ? this.completedPedDelaySum / this.pedestriansCompleted
        : 0;

    const elapsedHours = Math.max(1 / 3600, this.simTime / 3600);
    const vehicleThroughputPerHour = this.vehiclesCompleted / elapsedHours;
    const pedestrianThroughputPerHour = this.pedestriansCompleted / elapsedHours;

    // Rate-normalized Surrogate Safety Score: starts at 100, deducts per-100-agent conflict rates & collisions
    const exposure = Math.max(10, this.pedestriansSpawned);
    const nearMissRate = (this.nearMissCount / exposure) * 100;
    const severeRate = (this.severeConflictCount / exposure) * 100;
    const hardBrakeRate = (this.hardBrakeCount / Math.max(10, this.vehiclesSpawned)) * 100;
    const collisionPenalty = this.collisionCount * 28;

    const safetyRaw =
      100 -
      nearMissRate * 1.4 -
      severeRate * 3.2 -
      hardBrakeRate * 0.65 -
      collisionPenalty;
    const safetyScore = Math.max(0, Math.min(100, safetyRaw));

    const totalClassified = this.behindCarCrossings + this.frontDelayCrossings;
    const behindCarRatio =
      totalClassified > 0 ? this.behindCarCrossings / totalClassified : 0;

    return {
      simTime: this.simTime,
      vehiclesSpawned: this.vehiclesSpawned,
      vehiclesCompleted: this.vehiclesCompleted,
      pedestriansSpawned: this.pedestriansSpawned,
      pedestriansCompleted: this.pedestriansCompleted,
      meanVehicleSpeed,
      flowEfficiency,
      meanVehicleDelay,
      meanPedCausedVehicleDelay,
      vehicleThroughputPerHour,
      meanPedestrianDelay,
      pedestrianThroughputPerHour,
      nearMissCount: this.nearMissCount,
      severeConflictCount: this.severeConflictCount,
      collisionCount: this.collisionCount,
      hardBrakeCount: this.hardBrakeCount,
      minObservedTTC: this.minObservedTTC,
      behindCarCrossings: this.behindCarCrossings,
      frontDelayCrossings: this.frontDelayCrossings,
      behindCarRatio,
      safetyScore,
    };
  }
}

/**
 * Transparent multi-objective fitness function combining vehicle flow velocity,
 * throughput, Surrogate Safety Score, and pedestrian crossing delay.
 */
export function computeObjectiveScore(
  metrics: SimMetrics,
  demand: DemandConfig,
  weights: ObjectiveWeights
): number {
  // Normalize velocity, throughput, and ped delay onto ~0-100 scale, then take weighted average minus safety barrier
  const velTerm = metrics.flowEfficiency * 100; // ~0..100
  const throughputNorm =
    demand.vehicleRatePerHour > 0
      ? Math.min(1.2, metrics.vehicleThroughputPerHour / demand.vehicleRatePerHour) * 100
      : 100;
  const pedDelayPenalty = Math.min(100, metrics.meanPedestrianDelay * 4.5);
  const safetyTerm = metrics.safetyScore;
  const hardSafetyBarrier = metrics.collisionCount * 35 + metrics.severeConflictCount * 6;

  const weightSum =
    Math.max(0.01, weights.vehicleVelocity + weights.vehicleThroughput + weights.safety);

  const weighted =
    (weights.vehicleVelocity * velTerm +
      weights.vehicleThroughput * throughputNorm +
      weights.safety * safetyTerm -
      weights.pedestrianDelay * pedDelayPenalty) /
    weightSum;

  return weighted - hardSafetyBarrier;
}

/**
 * Runs a complete headless deterministic simulation episode and returns metrics + score.
 */
export function runHeadlessEpisode(
  config: EnvironmentConfig,
  demand: DemandConfig,
  weights: ObjectiveWeights
): EpisodeResult {
  const sim = new TrafficSimulation(config, demand);
  const totalSteps = Math.round(demand.durationSeconds / SIM_DT);
  for (let s = 0; s < totalSteps; s++) {
    sim.step(SIM_DT, true);
  }
  const metrics = sim.getMetrics();
  const objectiveScore = computeObjectiveScore(metrics, demand, weights);
  return { config, demand, metrics, objectiveScore };
}

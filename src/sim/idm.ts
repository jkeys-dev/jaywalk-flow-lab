import {
  BASE_FREE_FLOW_SPEED,
  DIRECTION_HEADING,
  isPointInRefugeIsland,
  lateralOffset,
  longitudinalProgress,
} from './geometry';
import type {
  Direction,
  EnvironmentConfig,
  IDMParams,
  IntersectionGeometry,
  Pedestrian,
  Vehicle,
} from './types';

export const DEFAULT_IDM_PARAMS: IDMParams = {
  desiredSpeed: BASE_FREE_FLOW_SPEED, // 13.4 m/s (~30 mph)
  timeHeadway: 1.5, // s
  minGap: 2.0, // m
  maxAccel: 1.45, // m/s^2
  comfortableDecel: 2.1, // m/s^2
  maxBrake: 8.0, // m/s^2 emergency cap
  delta: 4,
  length: 4.5, // m
  width: 2.0, // m
};

/**
 * Canonical Treiber-Hennecke-Helbing (2000) Intelligent Driver Model (IDM) acceleration.
 *
 *   a_IDM = a * [1 - (v / v0)^delta - (s*(v, dv) / s)^2]
 *   s*(v, dv) = s0 + max(0, v*T + (v * dv) / (2 * sqrt(a * b)))
 */
export function computeIDMAcceleration(
  v: number,
  v0: number,
  gap: number | null,
  approachingSpeedDiff: number,
  params: IDMParams = DEFAULT_IDM_PARAMS
): number {
  const safeV = Math.max(0, v);
  const safeV0 = Math.max(0.5, v0);
  // IDM free-road term: a*[1-(v/v0)^delta], floored at -b so speed-limit drops slow smoothly (Treiber & Kesting 2013)
  const freeAccel = Math.max(
    -params.comfortableDecel,
    params.maxAccel * (1 - Math.pow(safeV / safeV0, params.delta))
  );

  let interactionAccel = 0;
  if (gap !== null) {
    const safeGap = Math.max(0.12, gap);
    // IDM desired dynamic gap s*: standstill gap + time-headway buffer + braking distance for closing speed dv
    const dynamicGap =
      safeV * params.timeHeadway +
      (safeV * approachingSpeedDiff) /
        (2 * Math.sqrt(params.maxAccel * params.comfortableDecel));
    const sStar = params.minGap + Math.max(0, dynamicGap);
    // IDM braking term: -a*(s*/s)^2 grows sharply when actual gap shrinks below desired gap s*
    interactionAccel = -params.maxAccel * Math.pow(sStar / safeGap, 2);
  }

  const rawAccel = freeAccel + interactionAccel;
  // Clamp to physical tire-grip emergency brake (-maxBrake) and engine maxAccel
  return Math.max(-params.maxBrake, Math.min(params.maxAccel, rawAccel));
}

export interface VehicleControlDecision {
  accel: number;
  yieldingToPed: boolean;
  blockingPedId: number | null;
  minPedGap: number;
  minPedTTC: number;
}

/**
 * Determines whether a vehicle currently has permission to enter the intersection box
 * based on the configured intersection control policy.
 */
export function hasIntersectionClearance(
  vehicle: Vehicle,
  allVehicles: readonly Vehicle[],
  geom: IntersectionGeometry,
  config: EnvironmentConfig,
  simTime: number
): boolean {
  const box = geom.boxHalfWidth;

  // Check if any orthogonal vehicle is currently inside the intersection box
  const isEW = vehicle.dir === 'E' || vehicle.dir === 'W';
  let orthogonalInsideBox = false;
  let orthogonalCloserPriority = false;

  for (const other of allVehicles) {
    if (other.id === vehicle.id || other.completed) continue;
    const otherEW = other.dir === 'E' || other.dir === 'W';
    if (otherEW === isEW) continue;

    const inBox =
      Math.abs(other.pos.x) < box + 1.2 && Math.abs(other.pos.y) < box + 1.2;
    if (inBox) {
      orthogonalInsideBox = true;
      break;
    }

    // For four-way stop FIFO: orthogonal vehicle that arrived earlier at stop bar goes first
    if (
      config.intersectionControl === 'four-way-stop' &&
      other.stopState === 'stopped' &&
      other.stopArrivalTime !== null &&
      vehicle.stopArrivalTime !== null &&
      other.stopArrivalTime < vehicle.stopArrivalTime - 0.01
    ) {
      orthogonalCloserPriority = true;
    }

    // For mini-roundabout / all-way-yield: yield to approaching orthogonal vehicle within 12m
    if (
      (config.intersectionControl === 'all-way-yield' ||
        config.intersectionControl === 'mini-roundabout') &&
      other.stopState !== 'exiting'
    ) {
      const otherProg = longitudinalProgress(other.pos, other.dir);
      const distToCenter = -otherProg;
      if (distToCenter > 0 && distToCenter < box + 8.5 && other.speed > 1.5) {
        // Yield to left (standard roundabout / right-of-way conflict)
        const otherIsToLeft =
          (vehicle.dir === 'E' && other.dir === 'S') ||
          (vehicle.dir === 'S' && other.dir === 'W') ||
          (vehicle.dir === 'W' && other.dir === 'N') ||
          (vehicle.dir === 'N' && other.dir === 'E');
        if (otherIsToLeft || distToCenter < box + 3.5) {
          orthogonalCloserPriority = true;
        }
      }
    }
  }

  if (orthogonalInsideBox) return false;

  switch (config.intersectionControl) {
    case 'four-way-stop': {
      // Mandatory complete stop dwell (1.45s) at the stop bar + FIFO queue clearance
      const requiredDwell = 1.45;
      if (vehicle.stopState !== 'stopped' && vehicle.stopState !== 'clearing') {
        return false;
      }
      if (vehicle.stopDwellTime < requiredDwell) {
        return false;
      }
      return !orthogonalCloserPriority;
    }

    case 'all-way-yield': {
      // Vehicles slow down at yield line (no forced full stop if orthogonal is clear)
      return !orthogonalCloserPriority;
    }

    case 'mini-roundabout': {
      // Continuous low-speed circulation through central island; only yield to circulating/left traffic
      return !orthogonalCloserPriority;
    }

    case 'smart-signal': {
      // 32s cycle: 14s EW green, 2s all-red, 14s NS green, 2s all-red
      const cycle = simTime % 32;
      const ewGreen = cycle < 14;
      const nsGreen = cycle >= 16 && cycle < 30;
      return isEW ? ewGreen : nsGreen;
    }
  }
}

/**
 * Evaluates full longitudinal IDM acceleration for a vehicle, accounting for:
 * 1. Leading vehicle in the same lane
 * 2. Intersection stop bar / yield line / roundabout speed limit
 * 3. Pedestrians inside the forward lane corridor within driver sightline distance
 */
export function evaluateVehicleAcceleration(
  vehicle: Vehicle,
  allVehicles: readonly Vehicle[],
  pedestrians: readonly Pedestrian[],
  geom: IntersectionGeometry,
  config: EnvironmentConfig,
  simTime: number,
  params: IDMParams = DEFAULT_IDM_PARAMS
): VehicleControlDecision {
  const prog = longitudinalProgress(vehicle.pos, vehicle.dir);
  const frontBumper = prog + vehicle.length / 2;

  // Local speed limit: slow down smoothly inside mini-roundabout / intersection turns
  let localV0 = vehicle.desiredSpeed;
  if (
    config.intersectionControl === 'mini-roundabout' &&
    Math.abs(prog) < geom.boxHalfWidth + 6
  ) {
    localV0 = Math.min(localV0, 6.2); // ~14 mph roundabout circulating speed
  } else if (
    config.intersectionControl === 'all-way-yield' &&
    prog < 0 &&
    prog > -(geom.stopLineDist + 8)
  ) {
    localV0 = Math.min(localV0, 6.8);
  }

  // 1. Free-road baseline IDM acceleration
  let minAccel = computeIDMAcceleration(vehicle.speed, localV0, null, 0, params);

  // 2. Leading vehicle in the same direction / lane
  let leadVehGap: number | null = null;
  let leadVehDv = 0;

  for (const other of allVehicles) {
    if (other.id === vehicle.id || other.completed || other.dir !== vehicle.dir) continue;
    const otherProg = longitudinalProgress(other.pos, vehicle.dir);
    const otherRear = otherProg - other.length / 2;
    const gap = otherRear - frontBumper;
    if (gap > -1.0 && (leadVehGap === null || gap < leadVehGap)) {
      leadVehGap = Math.max(0.15, gap);
      leadVehDv = vehicle.speed - other.speed;
    }
  }

  if (leadVehGap !== null) {
    const aLead = computeIDMAcceleration(
      vehicle.speed,
      localV0,
      leadVehGap,
      leadVehDv,
      params
    );
    if (aLead < minAccel) minAccel = aLead;
  }

  // 3. Intersection stop / yield / signal control
  const stopCoord = -geom.stopLineDist;
  const distToStopBar = stopCoord - frontBumper;
  const cleared = hasIntersectionClearance(vehicle, allVehicles, geom, config, simTime);

  if (vehicle.stopState !== 'clearing' && vehicle.stopState !== 'exiting') {
    if (distToStopBar > -1.5 && distToStopBar < 42) {
      const mustStopAtBar =
        !cleared &&
        (config.intersectionControl === 'four-way-stop' ||
          config.intersectionControl === 'smart-signal' ||
          distToStopBar < 16);

      if (mustStopAtBar) {
        // Virtual stationary obstacle at stop line (offset by minGap so front bumper lands right on bar)
        const virtualGap = Math.max(0.15, distToStopBar + params.minGap - 0.15);
        const aStop = computeIDMAcceleration(
          vehicle.speed,
          localV0,
          virtualGap,
          vehicle.speed,
          params
        );
        if (aStop < minAccel) minAccel = aStop;
      }
    }
  }

  // 4. Pedestrian yield check (ONLY pedestrians AHEAD of the vehicle's front bumper!)
  // Crucially, a pedestrian crossing BEHIND the vehicle has longitudinal distance < 0
  // and therefore imposes ZERO braking or delay on this vehicle.
  let yieldingToPed = false;
  let blockingPedId: number | null = null;
  let minPedGap = Infinity;
  let minPedTTC = Infinity;

  const laneLatCenter = geom.laneOffset;
  const laneHalfCorridor = geom.laneWidth / 2 + 0.28;

  for (const ped of pedestrians) {
    if (ped.completed) continue;
    // Pedestrians safely on sidewalk or inside a raised center refuge island do NOT block cars
    if (
      ped.phase === 'approaching-curb' ||
      ped.phase === 'waiting-curb' ||
      ped.phase === 'waiting-refuge' ||
      ped.phase === 'exiting-sidewalk'
    ) {
      continue;
    }
    if (isPointInRefugeIsland(ped.pos, geom)) {
      continue;
    }

    const pedProg = longitudinalProgress(ped.pos, vehicle.dir);
    const pedLat = lateralOffset(ped.pos, vehicle.dir);
    // Bumper-to-pedestrian gap along heading: negative means behind the car (0 delay)
    const gapToPed = pedProg - ped.radius - frontBumper;

    // Effective driver sightline depends on whether the pedestrian is at a marked/bulb-out
    // crossing vs stepping out unexpectedly from between curb-parked vehicles mid-block.
    const isMarkedOrGuided =
      ped.crossingStyle === 'marked-front' ||
      ped.crossingStyle === 'setback-behind' ||
      ped.crossingStyle === 'opportunistic-behind-car';
    const bulbFraction = Math.min(1, config.curbExtensionMeters / 2.25);
    const effectiveSightline = isMarkedOrGuided
      ? geom.sightlineDistance + 6.0
      : 8.2 + bulbFraction * 13.5 + config.behindCarAwareness * 4.5;

    // Must be physically AHEAD of the vehicle and within effective driver sightline distance
    if (gapToPed < -0.35 || gapToPed > effectiveSightline) continue;

    // Lateral overlap check: is the pedestrian in or immediately entering this vehicle's lane?
    const latDistFromLane = Math.abs(pedLat - laneLatCenter);
    // Project pedestrian lateral motion 0.9s ahead for proactive yielding
    const pedLatVel =
      ped.vel.x * (DIRECTION_HEADING[vehicle.dir].y === 0 ? 0 : -DIRECTION_HEADING[vehicle.dir].y) +
      ped.vel.y * (DIRECTION_HEADING[vehicle.dir].x === 0 ? 0 : DIRECTION_HEADING[vehicle.dir].x);
    const futureLatDist = Math.abs(pedLat + pedLatVel * 0.9 - laneLatCenter);

    const inCorridor =
      latDistFromLane < laneHalfCorridor || futureLatDist < laneHalfCorridor - 0.15;

    if (!inCorridor) continue;

    // If vehicle is ALREADY inside the intersection box and pedestrian is at an exit crosswalk
    // far ahead, still yield, but if pedestrian is at the upstream side behind us, gapToPed < 0 already filtered it.
    if (gapToPed < minPedGap) {
      minPedGap = Math.max(0.05, gapToPed);
      blockingPedId = ped.id;
    }

    if (vehicle.speed > 0.25 && gapToPed > 0) {
      // Surrogate safety Time-To-Collision: seconds until impact at current constant speed
      const ttc = gapToPed / vehicle.speed;
      if (ttc < minPedTTC) minPedTTC = ttc;
    }
  }

  if (minPedGap < Infinity) {
    // Vehicle treats the pedestrian in its forward lane as a stationary obstacle with 1.4m safety buffer
    const effectivePedGap = Math.max(0.12, minPedGap - 0.6);
    const aPed = computeIDMAcceleration(
      vehicle.speed,
      localV0,
      effectivePedGap,
      vehicle.speed,
      params
    );

    // If pedestrian requires slower acceleration than road/leader/stop-bar alone, car is yielding to ped
    if (aPed < minAccel - 0.12 || (vehicle.speed < 0.8 && minPedGap < 6.5 && cleared)) {
      yieldingToPed = true;
      minAccel = Math.min(minAccel, aPed);
    }
  }

  return {
    accel: minAccel,
    yieldingToPed,
    blockingPedId,
    minPedGap,
    minPedTTC,
  };
}

/**
 * Updates vehicle stop-sign state machine cleanly after kinematics integration.
 */
export function updateVehicleStopState(
  vehicle: Vehicle,
  allVehicles: readonly Vehicle[],
  geom: IntersectionGeometry,
  config: EnvironmentConfig,
  simTime: number,
  dt: number
): void {
  const prog = longitudinalProgress(vehicle.pos, vehicle.dir);
  const frontBumper = prog + vehicle.length / 2;
  const stopCoord = -geom.stopLineDist;
  const distToStopBar = stopCoord - frontBumper;

  if (vehicle.stopState === 'approaching') {
    if (config.intersectionControl === 'four-way-stop') {
      if (distToStopBar <= 2.4 && distToStopBar >= -1.8 && vehicle.speed <= 0.35) {
        vehicle.stopState = 'stopped';
        vehicle.stopArrivalTime = simTime;
        vehicle.stopDwellTime = 0;
      }
    } else {
      // Yield / Roundabout / Signal: transition directly to clearing once passing stop bar
      if (distToStopBar <= 0.6 && hasIntersectionClearance(vehicle, allVehicles, geom, config, simTime)) {
        vehicle.stopState = 'clearing';
      }
    }
  } else if (vehicle.stopState === 'stopped') {
    vehicle.stopDwellTime += dt;
    if (hasIntersectionClearance(vehicle, allVehicles, geom, config, simTime)) {
      vehicle.stopState = 'clearing';
    }
  } else if (vehicle.stopState === 'clearing') {
    if (prog > geom.boxHalfWidth + 1.5) {
      vehicle.stopState = 'exiting';
    }
  }
}

export function getSpawnPositionForDirection(
  dir: Direction,
  geom: IntersectionGeometry
): { pos: { x: number; y: number }; heading: { x: number; y: number } } {
  const h = DIRECTION_HEADING[dir];
  const r = { x: -h.y, y: h.x }; // right-hand normal in canvas coords (+x East, +y South)
  const spawnDist = geom.worldHalfExtent;
  return {
    pos: {
      x: -h.x * spawnDist + r.x * geom.laneOffset,
      y: -h.y * spawnDist + r.y * geom.laneOffset,
    },
    heading: { ...h },
  };
}

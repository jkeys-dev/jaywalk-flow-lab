import {
  DIRECTION_RIGHT,
  getApproachArmAxis,
  getEffectiveCurbHalfWidth,
  longitudinalProgress,
} from './geometry';
import type {
  Direction,
  EnvironmentConfig,
  IntersectionGeometry,
  Pedestrian,
  SFMParams,
  Vec2,
  Vehicle,
  WallSegment,
} from './types';

export const DEFAULT_SFM_PARAMS: SFMParams = {
  meanDesiredSpeed: 1.34, // Weidmann (1993) urban mean walking speed (m/s)
  speedStdDev: 0.18,
  relaxationTime: 0.5, // Helbing & Molnar (1995) tau (s)
  mass: 75, // kg
  radius: 0.3, // m
  pedRepulsionA: 220, // N (outdoor urban non-panic crowd)
  pedRepulsionB: 0.35, // m
  wallRepulsionA: 480, // N
  wallRepulsionB: 0.28, // m
  vehRepulsionA: 1200, // N
  vehRepulsionB: 0.36, // m (tight clearance around vehicle chassis; avoids trapping peds between stopped cars)
  bodyStiffness: 12000, // N/m
};

export function oppositeDirection(dir: Direction): Direction {
  switch (dir) {
    case 'E':
      return 'W';
    case 'W':
      return 'E';
    case 'N':
      return 'S';
    case 'S':
      return 'N';
  }
}

/** Converts world point to (armDist, lat) local coordinates on a given approach arm. */
export function worldToArmLocal(
  pos: Vec2,
  arm: Direction
): { armDist: number; lat: number } {
  const axis = getApproachArmAxis(arm);
  const perp = DIRECTION_RIGHT[arm];
  return {
    armDist: pos.x * axis.x + pos.y * axis.y,
    lat: pos.x * perp.x + pos.y * perp.y,
  };
}

/** Converts (armDist, lat) local coordinates on an approach arm back to world (x, y). */
export function armLocalToWorld(
  armDist: number,
  lat: number,
  arm: Direction
): Vec2 {
  const axis = getApproachArmAxis(arm);
  const perp = DIRECTION_RIGHT[arm];
  return {
    x: axis.x * armDist + perp.x * lat,
    y: axis.y * armDist + perp.y * lat,
  };
}

/** Closest point on a finite line segment AB to point P */
function closestPointOnSegment(p: Vec2, seg: WallSegment): Vec2 {
  const dx = seg.x2 - seg.x1;
  const dy = seg.y2 - seg.y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return { x: seg.x1, y: seg.y1 };
  // Orthogonal scalar projection of AP onto AB, clamped to [0, 1] segment endpoints
  const t = Math.max(
    0,
    Math.min(1, ((p.x - seg.x1) * dx + (p.y - seg.y1) * dy) / lenSq)
  );
  return { x: seg.x1 + t * dx, y: seg.y1 + t * dy };
}

/**
 * Evaluates whether a specific lane on `arm` is safe/acceptable to cross at `armDist`.
 * Models microscopic TTC / gap-acceptance (Brewer et al. 2006 / Schroeder & Rouphail 2011).
 *
 * Returns:
 * - `canCross`: whether the pedestrian decides to step into this lane now
 * - `behindVehicle`: whether there is a stopped/passing vehicle immediately ahead of `armDist`
 *   that the pedestrian is slipping behind without delaying it
 */
function evaluateLaneGap(
  arm: Direction,
  isIncomingLane: boolean,
  crossArmDist: number,
  crossingTimeNeeded: number,
  vehicles: readonly Vehicle[],
  geom: IntersectionGeometry,
  config: EnvironmentConfig
): { canCross: boolean; behindVehicle: boolean; minTTC: number } {
  const targetDir = isIncomingLane ? arm : oppositeDirection(arm);
  let minTTC = Infinity;
  let blockedByStoppedCar = false;
  let behindVehicle = false;
  let approachingFastThreat = false;

  // Risk tolerance: unmodified jaywalking with low behind-car awareness & no bulb-outs
  // accepts tighter, riskier gaps; engineered safe-jaywalk signage maintains conservative TTC margins.
  const recklessFactor =
    config.jaywalkPermissiveness *
    (1 - 0.8 * config.behindCarAwareness) *
    (1 - 0.45 * Math.min(1, config.curbExtensionMeters / 2.2));
  const safetyBuffer =
    0.92 - 0.72 * recklessFactor + 0.18 * config.behindCarAwareness;

  for (const v of vehicles) {
    if (v.completed || v.dir !== targetDir) continue;

    // Convert vehicle position to armDist along `arm`
    const vArmDist = isIncomingLane
      ? -longitudinalProgress(v.pos, arm)
      : longitudinalProgress(v.pos, targetDir);

    const halfLen = v.length / 2;
    // Physical overlap right at the crossing line
    if (Math.abs(vArmDist - crossArmDist) < halfLen + 0.75) {
      blockedByStoppedCar = true;
      break;
    }

    if (isIncomingLane) {
      // Incoming vehicles move toward decreasing armDist (toward intersection origin)
      const vFrontArmDist = vArmDist - halfLen;
      const vRearArmDist = vArmDist + halfLen;

      if (crossArmDist > vRearArmDist && crossArmDist < vRearArmDist + 6.0) {
        // Pedestrian is BEHIND this incoming vehicle!
        behindVehicle = true;
        continue;
      }

      if (vFrontArmDist > crossArmDist) {
        // Vehicle is UPSTREAM of crossing and approaching it
        const distToCross = vFrontArmDist - crossArmDist;
        // If vehicle is stopped/nearly stopped at a marked front crosswalk at a 4-way stop,
        // pedestrian asserts right-of-way and crosses in front of it!
        const isAtStopLineYielding =
          !geom.crosswalkBehindStopLine &&
          Math.abs(crossArmDist - geom.crosswalkDist) < 2.2 &&
          v.speed < 2.2 &&
          distToCross < 7.5;

        if (!isAtStopLineYielding) {
          const effSpeed = Math.max(v.speed, 1.5);
          const ttc = distToCross / effSpeed;
          if (ttc < minTTC) minTTC = ttc;

          // At a marked corner crosswalk, pedestrians assert right-of-way when approaching cars are slow;
          // at a setback crossing behind Car #1, pedestrians with behind-car awareness wait for fast cars
          // rather than jumping in front of them.
          const canForceYield =
            !geom.crosswalkBehindStopLine &&
            Math.abs(crossArmDist - geom.crosswalkDist) < 2.4 &&
            distToCross > 3.0 &&
            v.speed < 4.5;

          const recklessDart =
            recklessFactor > 0.35 &&
            distToCross > 4.5 &&
            ttc > crossingTimeNeeded * 0.45;

          if (!canForceYield && !recklessDart && ttc < crossingTimeNeeded + safetyBuffer) {
            approachingFastThreat = true;
          }
        }
      }
    } else {
      // Outgoing vehicles move toward increasing armDist (away from intersection origin)
      const vFrontArmDist = vArmDist + halfLen;
      const vRearArmDist = vArmDist - halfLen;

      if (crossArmDist < vRearArmDist && crossArmDist > vRearArmDist - 6.0) {
        behindVehicle = true;
        continue;
      }

      if (vFrontArmDist < crossArmDist) {
        // Vehicle is approaching our crossing from the intersection box
        const distToCross = crossArmDist - vFrontArmDist;
        // Outgoing vehicles clearing the intersection are actively accelerating
        const projectedSpeed =
          v.stopState === 'clearing' || v.stopState === 'exiting'
            ? Math.max(v.speed, 5.8)
            : Math.max(v.speed, 2.0);
        const ttc = distToCross / projectedSpeed;
        if (ttc < minTTC) minTTC = ttc;
        if (ttc < crossingTimeNeeded + safetyBuffer) {
          approachingFastThreat = true;
        }
      }
    }
  }

  return {
    canCross: !blockedByStoppedCar && !approachingFastThreat,
    behindVehicle,
    minTTC,
  };
}

/**
 * Dynamically updates a pedestrian's crossing target and phase (curb gap acceptance,
 * behind-car opportunistic shift, and 2-stage refuge island crossing).
 */
export function updatePedestrianDecision(
  ped: Pedestrian,
  vehicles: readonly Vehicle[],
  geom: IntersectionGeometry,
  config: EnvironmentConfig,
  dt: number
): void {
  const { armDist, lat } = worldToArmLocal(ped.pos, ped.arm);
  const effCurb = getEffectiveCurbHalfWidth(armDist, geom);
  const hasRefuge = geom.refugeWidth >= 0.7;

  // 1. Dynamic behind-car opportunistic targeting while approaching or waiting at curb
  if (
    (ped.phase === 'approaching-curb' || ped.phase === 'waiting-curb') &&
    (config.behindCarAwareness > 0.1 || config.jaywalkPermissiveness > 0.1)
  ) {
    // Look for an incoming vehicle stopped or braking near the stop line on this arm
    let bestRearTarget: number | null = null;
    for (const v of vehicles) {
      if (v.completed || v.dir !== ped.arm) continue;
      const vArmDist = -longitudinalProgress(v.pos, ped.arm);
      const vRear = vArmDist + v.length / 2;
      if (
        vArmDist >= geom.stopLineDist - 2.0 &&
        vArmDist <= geom.stopLineDist + 8.5 &&
        v.speed < 5.5
      ) {
        const candidateDist = vRear + 1.4;
        // Check channeling constraints: corner barriers keep pedestrians at >= crosswalkDist - 1.5
        const minAllowed =
          config.jaywalkChanneling === 'corner-barriers' ||
          config.jaywalkChanneling === 'behind-car-chicanes'
            ? geom.crosswalkDist - 1.8
            : geom.boxHalfWidth + 1.6;
        const maxAllowed =
          config.jaywalkChanneling === 'behind-car-chicanes'
            ? geom.crosswalkDist + 2.4
            : geom.stopLineDist + 16.0;

        if (candidateDist >= minAllowed && candidateDist <= maxAllowed) {
          // Compare utility of stepping behind the car vs staying at current target
          const detour = Math.abs(candidateDist - armDist);
          const willingness =
            config.behindCarAwareness * 7.5 + config.jaywalkPermissiveness * 4.5;
          if (detour <= willingness) {
            bestRearTarget = candidateDist;
            break;
          }
        }
      }
    }

    if (bestRearTarget !== null) {
      ped.targetCrossCoord = bestRearTarget;
      ped.crossingStyle = geom.crosswalkBehindStopLine
        ? 'setback-behind'
        : 'opportunistic-behind-car';
    }
  }

  // 2. Phase transitions
  if (ped.phase === 'approaching-curb') {
    const closeToCrossX = Math.abs(armDist - ped.targetCrossCoord) < 1.1;
    const closeToCurb = Math.abs(lat) <= effCurb + 0.9;
    if (closeToCrossX && closeToCurb) {
      ped.phase = 'waiting-curb';
    }
  }

  if (ped.phase === 'waiting-curb') {
    // Determine which lane is Stage 1 (near side) and Stage 2 (far side)
    const nearIsIncoming = ped.startSide === 1;
    const oneLaneWidth = effCurb - (hasRefuge ? geom.refugeWidth / 2 : 0);
    const stage1Time = oneLaneWidth / Math.max(0.8, ped.desiredSpeed);
    const fullCrossTime = (effCurb * 2) / Math.max(0.8, ped.desiredSpeed);

    const nearGap = evaluateLaneGap(
      ped.arm,
      nearIsIncoming,
      armDist,
      hasRefuge ? stage1Time : fullCrossTime * 0.65,
      vehicles,
      geom,
      config
    );

    if (hasRefuge) {
      // 2-stage crossing: only need safe gap in the NEAR lane!
      if (nearGap.canCross) {
        ped.phase = 'crossing-stage1';
        if (nearGap.behindVehicle) ped.crossedBehindVehicle = true;
      } else {
        ped.waitTime += dt;
      }
    } else {
      // 1-stage crossing: evaluate BOTH lanes (with patience decay if waiting long)
      const farGap = evaluateLaneGap(
        ped.arm,
        !nearIsIncoming,
        armDist,
        fullCrossTime * 0.85,
        vehicles,
        geom,
        config
      );

      // Impatience factor: if waiting > 4.5s at a marked crosswalk or reckless jaywalk, step out
      const impatientStep =
        ped.waitTime > 4.5 &&
        (Math.abs(armDist - geom.crosswalkDist) < 2.2 || config.jaywalkPermissiveness > 0.65);

      if ((nearGap.canCross && farGap.canCross) || (nearGap.canCross && impatientStep)) {
        ped.phase = 'crossing-stage1';
        if (nearGap.behindVehicle || farGap.behindVehicle) {
          ped.crossedBehindVehicle = true;
        }
      } else {
        ped.waitTime += dt;
      }
    }
  }

  if (ped.phase === 'crossing-stage1') {
    // Reached center of road (or refuge island)?
    const reachedCenter =
      ped.startSide === 1
        ? lat <= (hasRefuge ? geom.refugeWidth / 2 - 0.15 : 0.1)
        : lat >= -(hasRefuge ? geom.refugeWidth / 2 - 0.15 : 0.1);

    if (reachedCenter) {
      if (hasRefuge) {
        // Check if far lane is immediately clear; if so, walk straight through without pausing
        const farIsIncoming = ped.startSide === -1;
        const oneLaneWidth = effCurb - geom.refugeWidth / 2;
        const stage2Time = oneLaneWidth / Math.max(0.8, ped.desiredSpeed);
        const farGap = evaluateLaneGap(
          ped.arm,
          farIsIncoming,
          armDist,
          stage2Time,
          vehicles,
          geom,
          config
        );
        if (farGap.canCross) {
          ped.phase = 'crossing-stage2';
          if (farGap.behindVehicle) ped.crossedBehindVehicle = true;
        } else {
          ped.phase = 'waiting-refuge';
        }
      } else {
        ped.phase = 'crossing-stage2';
      }
    }
  }

  if (ped.phase === 'waiting-refuge') {
    const farIsIncoming = ped.startSide === -1;
    const oneLaneWidth = effCurb - geom.refugeWidth / 2;
    const stage2Time = oneLaneWidth / Math.max(0.8, ped.desiredSpeed);
    const farGap = evaluateLaneGap(
      ped.arm,
      farIsIncoming,
      armDist,
      stage2Time,
      vehicles,
      geom,
      config
    );
    if (farGap.canCross || (ped.waitTime > 10.0 && farGap.minTTC > 2.2)) {
      ped.phase = 'crossing-stage2';
      if (farGap.behindVehicle) ped.crossedBehindVehicle = true;
    } else {
      ped.waitTime += dt;
    }
  }

  if (ped.phase === 'crossing-stage2') {
    const reachedOppositeCurb =
      ped.startSide === 1 ? lat <= -(effCurb + 0.55) : lat >= effCurb + 0.55;
    if (reachedOppositeCurb) {
      ped.phase = 'exiting-sidewalk';
    }
  }
}

/**
 * Computes the current intermediate navigation waypoint for a pedestrian.
 * Applies a subtle right-hand keep-right lane offset (±0.42m) inside the crossing
 * corridor so opposing pedestrian streams pass cleanly without head-on equilibrium traps.
 */
function getPedestrianWaypoint(
  ped: Pedestrian,
  geom: IntersectionGeometry
): Vec2 {
  const effCurb = getEffectiveCurbHalfWidth(ped.targetCrossCoord, geom);
  const hasRefuge = geom.refugeWidth >= 0.7;
  // Natural right-hand side offset inside the 2.8m crossing corridor
  const laneKeepRight = ped.startSide * 0.42;
  const crossCoord = ped.targetCrossCoord + laneKeepRight;

  switch (ped.phase) {
    case 'approaching-curb':
      return armLocalToWorld(
        crossCoord,
        ped.startSide * (effCurb + 0.55),
        ped.arm
      );
    case 'waiting-curb':
      return armLocalToWorld(
        crossCoord,
        ped.startSide * (effCurb + 0.45),
        ped.arm
      );
    case 'crossing-stage1':
      // Without a refuge island, walk straight toward opposite curb with no mid-road slowdown!
      return armLocalToWorld(
        crossCoord,
        hasRefuge ? 0 : -ped.startSide * (effCurb + 1.4),
        ped.arm
      );
    case 'waiting-refuge':
      return armLocalToWorld(crossCoord, 0, ped.arm);
    case 'crossing-stage2':
      return armLocalToWorld(
        crossCoord,
        -ped.startSide * (effCurb + 1.4),
        ped.arm
      );
    case 'exiting-sidewalk':
      return ped.exitTarget;
  }
}

/**
 * Canonical Helbing & Molnar (1995) / Helbing, Farkas, Vicsek (2000) Social Force Model.
 *
 *   m * dv/dt = f_drive + sum(f_ped) + sum(f_wall) + sum(f_veh)
 */
export function computePedestrianSFMAcceleration(
  ped: Pedestrian,
  allPedestrians: readonly Pedestrian[],
  vehicles: readonly Vehicle[],
  geom: IntersectionGeometry,
  params: SFMParams = DEFAULT_SFM_PARAMS
): Vec2 {
  const target = getPedestrianWaypoint(ped, geom);

  // 1. Driving force toward target waypoint
  const dxT = target.x - ped.pos.x;
  const dyT = target.y - ped.pos.y;
  const distT = Math.hypot(dxT, dyT);

  let desiredVx = 0;
  let desiredVy = 0;
  const isWaiting = ped.phase === 'waiting-curb' || ped.phase === 'waiting-refuge';
  if (!isWaiting && distT > 0.08) {
    // Only ease speed at sidewalk exits; keep full brisk crossing speed inside the roadway
    const inRoadway = ped.phase === 'crossing-stage1' || ped.phase === 'crossing-stage2';
    const speedFactor = !inRoadway && distT < 0.8 ? distT / 0.8 : 1.0;
    desiredVx = (dxT / distT) * ped.desiredSpeed * speedFactor;
    desiredVy = (dyT / distT) * ped.desiredSpeed * speedFactor;
  } else if (isWaiting && distT > 0.15) {
    // Gently hold position at curb / refuge center
    desiredVx = (dxT / distT) * Math.min(0.6, distT);
    desiredVy = (dyT / distT) * Math.min(0.6, distT);
  }

  // SFM driving force (Helbing & Molnar 1995): accelerates toward desired velocity over relaxation time tau
  let fx = (params.mass * (desiredVx - ped.vel.x)) / params.relaxationTime;
  let fy = (params.mass * (desiredVy - ped.vel.y)) / params.relaxationTime;

  // 2. Pedestrian-pedestrian social + physical contact repulsion (with right-hand sidestep bias)
  for (const other of allPedestrians) {
    if (other.id === ped.id || other.completed) continue;
    const dx = ped.pos.x - other.pos.x;
    const dy = ped.pos.y - other.pos.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-4 || dist > 2.4) continue;

    const rSum = ped.radius + other.radius;
    const nx = dx / dist;
    const ny = dy / dist;
    // Helbing et al. (2000): exponential personal-space repulsion + Hookean body push on overlap
    const socialMag = params.pedRepulsionA * Math.exp((rSum - dist) / params.pedRepulsionB);
    const bodyMag = dist < rSum ? params.bodyStiffness * (rSum - dist) : 0;
    const total = socialMag + bodyMag;
    // Slight tangential sidestep breaks symmetric head-on deadlocks (Moussaid et al. 2011)
    const tx = -ny;
    const ty = nx;
    const sideBias = socialMag * 0.35;
    fx += total * nx + sideBias * tx;
    fy += total * ny + sideBias * ty;
  }

  // 3. Wall / barrier / planter obstacle repulsion
  for (const wall of geom.walls) {
    const closest = closestPointOnSegment(ped.pos, wall);
    const dx = ped.pos.x - closest.x;
    const dy = ped.pos.y - closest.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-4 || dist > 2.2) continue;

    const nx = dx / dist;
    const ny = dy / dist;
    const socialMag =
      params.wallRepulsionA * Math.exp((ped.radius - dist) / params.wallRepulsionB);
    const bodyMag = dist < ped.radius ? params.bodyStiffness * (ped.radius - dist) : 0;
    const total = socialMag + bodyMag;
    fx += total * nx;
    fy += total * ny;
  }

  // 4. Vehicle repulsion field (only active when pedestrian is in the roadway)
  if (ped.phase === 'crossing-stage1' || ped.phase === 'crossing-stage2') {
    for (const veh of vehicles) {
      if (veh.completed) continue;
      // Rotate ped offset into vehicle frame and clamp to car box to find shortest surface distance
      const relX = ped.pos.x - veh.pos.x;
      const relY = ped.pos.y - veh.pos.y;
      const along = relX * veh.heading.x + relY * veh.heading.y;
      const perp = relX * -veh.heading.y + relY * veh.heading.x;

      const clampedAlong = Math.max(-veh.length / 2, Math.min(veh.length / 2, along));
      const clampedPerp = Math.max(-veh.width / 2, Math.min(veh.width / 2, perp));

      const dAlong = along - clampedAlong;
      const dPerp = perp - clampedPerp;
      const surfaceDist = Math.hypot(dAlong, dPerp);

      if (surfaceDist > 1.8) continue;

      // Normal pointing away from vehicle box surface in world coords
      const localNx = surfaceDist > 1e-4 ? dAlong / surfaceDist : 0;
      const localNy = surfaceDist > 1e-4 ? dPerp / surfaceDist : 1;
      const wx = localNx * veh.heading.x - localNy * veh.heading.y;
      const wy = localNx * veh.heading.y + localNy * veh.heading.x;

      // Stationary/yielding cars only exert gentle bumper clearance so pedestrians can walk
      // smoothly across the crosswalk; moving vehicles exert strong avoidance repulsion.
      const speedScale = veh.speed < 0.4 ? 0.08 : 0.25 + Math.min(1.5, veh.speed / 4.5);
      const frontBoost = along > 0 && veh.speed > 0.6 ? 1.45 : 0.75;
      const mag =
        params.vehRepulsionA *
        speedScale *
        frontBoost *
        Math.exp((ped.radius - surfaceDist) / params.vehRepulsionB);
      const bodyMag =
        surfaceDist < ped.radius ? params.bodyStiffness * (ped.radius - surfaceDist) : 0;

      // Tangential glide around stopped car bumpers aligned with pedestrian's desired direction
      let glideX = 0;
      let glideY = 0;
      if (surfaceDist < 0.75 && distT > 0.1) {
        const t1x = -wy;
        const t1y = wx;
        const dot = t1x * (dxT / distT) + t1y * (dyT / distT);
        const sign = dot >= 0 ? 1 : -1;
        const glideMag = (mag + bodyMag * 0.25) * 0.45;
        glideX = sign * t1x * glideMag;
        glideY = sign * t1y * glideMag;
      }

      fx += (mag + bodyMag) * wx + glideX;
      fy += (mag + bodyMag) * wy + glideY;
    }
  }

  // Newton's 2nd law (a = F / m), capped at 7.5 m/s^2 for Euler stability
  let ax = fx / params.mass;
  let ay = fy / params.mass;
  const aMag = Math.hypot(ax, ay);
  const maxAccel = 7.5;
  if (aMag > maxAccel) {
    ax = (ax / aMag) * maxAccel;
    ay = (ay / aMag) * maxAccel;
  }

  return { x: ax, y: ay };
}

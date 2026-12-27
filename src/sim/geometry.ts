import type {
  CrosswalkZone,
  CurbBulbOut,
  Direction,
  EnvironmentConfig,
  IntersectionGeometry,
  RefugeIsland,
  Vec2,
  WallSegment,
} from './types';

export const BASE_FREE_FLOW_SPEED = 13.4; // m/s (~30 mph urban street)
export const WORLD_HALF_EXTENT = 62; // meters from center to spawn/exit boundary
export const LANE_WIDTH = 3.2; // meters (urban collector lane)
export const CURB_BUFFER = 2.4; // meters (parking / shoulder reclaimable by bulb-out)

export const DIRECTION_HEADING: Record<Direction, Vec2> = {
  E: { x: 1, y: 0 },
  W: { x: -1, y: 0 },
  S: { x: 0, y: 1 },
  N: { x: 0, y: -1 },
};

/** Right-hand normal vector in screen-aligned coordinates (+x East, +y South) */
export const DIRECTION_RIGHT: Record<Direction, Vec2> = {
  E: { x: 0, y: 1 },
  W: { x: 0, y: -1 },
  S: { x: -1, y: 0 },
  N: { x: 1, y: 0 },
};

/**
 * Returns the approach arm's outward unit vector (pointing away from origin
 * into the incoming lane of vehicles heading in direction `dir`).
 */
export function getApproachArmAxis(dir: Direction): Vec2 {
  const h = DIRECTION_HEADING[dir];
  return { x: -h.x, y: -h.y };
}

/**
 * Converts a vehicle's world position to signed longitudinal progress along its travel direction.
 * Negative = approaching intersection; 0 = intersection center; positive = exiting.
 */
export function longitudinalProgress(pos: Vec2, dir: Direction): number {
  const h = DIRECTION_HEADING[dir];
  // Dot product along travel axis: meters ahead of (-) or past (+) intersection center
  return pos.x * h.x + pos.y * h.y;
}

/**
 * Converts a point to signed lateral offset relative to the center of the road aligned with `dir`.
 * Positive = vehicle's right side (its own driving lane).
 */
export function lateralOffset(pos: Vec2, dir: Direction): number {
  const r = DIRECTION_RIGHT[dir];
  // Dot product along right-hand normal: sideways distance from road centerline
  return pos.x * r.x + pos.y * r.y;
}

/**
 * Builds the complete deterministic 2D intersection geometry from an EnvironmentConfig.
 */
export function buildIntersectionGeometry(config: EnvironmentConfig): IntersectionGeometry {
  const refugeWidth = Math.max(0, Math.min(2.4, config.refugeIslandWidthMeters));
  const curbExt = Math.max(0, Math.min(CURB_BUFFER - 0.15, config.curbExtensionMeters));

  // Cross-section from road center outward: half-refuge -> driving lane -> curb parking shoulder
  const laneOffset = refugeWidth / 2 + LANE_WIDTH / 2;
  const travelHalfWidth = refugeWidth / 2 + LANE_WIDTH;
  const curbHalfWidth = travelHalfWidth + CURB_BUFFER;
  const crossingCurbHalfWidth = Math.max(travelHalfWidth + 0.15, curbHalfWidth - curbExt);
  const boxHalfWidth = curbHalfWidth + 0.8;

  // Determine stop line & crosswalk placement along each approach arm (distance from origin).
  // Traditional layout (crosswalkOffsetMeters <= 1.5):
  //   Crosswalk sits at intersection corner (boxHalfWidth + 1.8m), and vehicles MUST stop
  //   behind the crosswalk (boxHalfWidth + 4.4m) so pedestrians cross IN FRONT of stopped cars.
  // Set-back layout (crosswalkOffsetMeters > 1.5):
  //   Vehicles pull up near the intersection throat (stopLineDist), while the crosswalk shifts
  //   upstream behind the 1st stopped vehicle's rear bumper (crosswalkDist = stopLineDist + offset).
  const offset = Math.max(0, Math.min(18, config.crosswalkOffsetMeters));
  const advance = Math.max(0, Math.min(6, config.stopLineAdvanceMeters));

  let stopLineDist: number;
  let crosswalkDist: number;
  let crosswalkBehindStopLine: boolean;

  if (offset < 2.5) {
    // Traditional: crosswalk is ahead of stop bar (in front of waiting vehicle)
    crosswalkDist = boxHalfWidth + 1.8 + offset * 0.4;
    stopLineDist = crosswalkDist + 2.5 - Math.min(1.0, advance * 0.2);
    crosswalkBehindStopLine = false;
  } else {
    // Set-back crossing: stop bar advances to intersection throat; crossing sits behind Car #1
    const baseStop = boxHalfWidth + 1.4;
    stopLineDist = Math.max(boxHalfWidth + 0.35, baseStop - advance * 0.18);
    crosswalkDist = stopLineDist + offset;
    crosswalkBehindStopLine = crosswalkDist > stopLineDist + 4.2;
  }

  // Linear sightline gain as bulb-outs clear parked-car occlusion (13.5m base -> ~30.5m clear)
  const sightlineDistance = 13.5 + (curbExt / CURB_BUFFER) * 14.5 + (refugeWidth > 0.6 ? 2.5 : 0);

  const arms: Direction[] = ['E', 'W', 'N', 'S'];
  const crosswalks: CrosswalkZone[] = [];
  const refugeIslands: RefugeIsland[] = [];
  const bulbOuts: CurbBulbOut[] = [];
  const walls: WallSegment[] = [];

  for (const dir of arms) {
    // Approach arm extends in direction `-heading` from origin
    const armAxis = getApproachArmAxis(dir);
    const perp = DIRECTION_RIGHT[dir];
    const center: Vec2 = {
      x: armAxis.x * crosswalkDist,
      y: armAxis.y * crosswalkDist,
    };

    const isHorizontalArm = dir === 'E' || dir === 'W';
    const armCoord = isHorizontalArm ? center.x : center.y;

    crosswalks.push({
      arm: dir,
      center,
      stripeWidth: 2.8,
      spanLength: crossingCurbHalfWidth * 2,
      isBehindStopLine: crosswalkBehindStopLine,
      armCoord,
    });

    // Raised center refuge island along the crossing zone (if enabled)
    if (refugeWidth >= 0.7) {
      const islandLength = 7.5;
      const islandCenterDist = Math.max(boxHalfWidth + islandLength / 2 + 1.2, crosswalkDist);
      const icx = armAxis.x * islandCenterDist;
      const icy = armAxis.y * islandCenterDist;
      refugeIslands.push({
        arm: dir,
        x: icx,
        y: icy,
        width: isHorizontalArm ? islandLength : refugeWidth,
        length: isHorizontalArm ? refugeWidth : islandLength,
      });
    }

    // Curb bulb-outs flanking the crossing zone (if curbExtensionMeters > 0.25)
    if (curbExt > 0.25) {
      const bulbLen = 6.0;
      const bulbDepth = curbExt;
      for (const side of [-1, 1] as const) {
        const bx = armAxis.x * crosswalkDist + perp.x * side * (curbHalfWidth - bulbDepth / 2);
        const by = armAxis.y * crosswalkDist + perp.y * side * (curbHalfWidth - bulbDepth / 2);
        bulbOuts.push({
          x: bx,
          y: by,
          width: isHorizontalArm ? bulbLen : bulbDepth,
          height: isHorizontalArm ? bulbDepth : bulbLen,
        });
      }
    }

    // Physical SFM barrier / planter / guardrail segments along the curb
    if (
      config.jaywalkChanneling === 'corner-barriers' ||
      config.jaywalkChanneling === 'behind-car-chicanes'
    ) {
      // Place corner guardrails between the intersection box and the setback crossing opening
      const guardStart = boxHalfWidth + 0.5;
      const guardEnd = Math.max(guardStart + 1.0, crosswalkDist - 2.2);
      if (guardEnd > guardStart + 0.8) {
        for (const side of [-1, 1] as const) {
          const curbOffset = curbHalfWidth + 0.25;
          walls.push({
            x1: armAxis.x * guardStart + perp.x * side * curbOffset,
            y1: armAxis.y * guardStart + perp.y * side * curbOffset,
            x2: armAxis.x * guardEnd + perp.x * side * curbOffset,
            y2: armAxis.y * guardEnd + perp.y * side * curbOffset,
            kind: 'barrier',
          });
        }
      }

      if (config.jaywalkChanneling === 'behind-car-chicanes') {
        // Also place short planter guide rails upstream of the crossing pocket to focus crossing
        const upstreamStart = crosswalkDist + 2.6;
        const upstreamEnd = crosswalkDist + 7.2;
        for (const side of [-1, 1] as const) {
          const curbOffset = curbHalfWidth + 0.25;
          walls.push({
            x1: armAxis.x * upstreamStart + perp.x * side * curbOffset,
            y1: armAxis.y * upstreamStart + perp.y * side * curbOffset,
            x2: armAxis.x * upstreamEnd + perp.x * side * curbOffset,
            y2: armAxis.y * upstreamEnd + perp.y * side * curbOffset,
            kind: 'planter',
          });
        }
      }
    }
  }

  return {
    worldHalfExtent: WORLD_HALF_EXTENT,
    laneWidth: LANE_WIDTH,
    curbBuffer: CURB_BUFFER,
    refugeWidth,
    laneOffset,
    travelHalfWidth,
    curbHalfWidth,
    crossingCurbHalfWidth,
    boxHalfWidth,
    stopLineDist,
    crosswalkDist,
    crosswalkBehindStopLine,
    sightlineDistance,
    crosswalks,
    refugeIslands,
    bulbOuts,
    walls,
  };
}

/**
 * Checks whether a point lies inside any raised center refuge island.
 */
export function isPointInRefugeIsland(pos: Vec2, geom: IntersectionGeometry): boolean {
  for (const island of geom.refugeIslands) {
    if (
      Math.abs(pos.x - island.x) <= island.width / 2 + 0.2 &&
      Math.abs(pos.y - island.y) <= island.length / 2 + 0.2
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Computes effective curb half-width at a given distance along an approach arm.
 */
export function getEffectiveCurbHalfWidth(
  armDistFromOrigin: number,
  geom: IntersectionGeometry
): number {
  if (Math.abs(armDistFromOrigin - geom.crosswalkDist) <= 3.2) {
    return geom.crossingCurbHalfWidth;
  }
  return geom.curbHalfWidth;
}

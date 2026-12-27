export interface Vec2 {
  x: number;
  y: number;
}

/** Cardinal approach directions (direction the vehicle is heading) */
export type Direction = 'E' | 'W' | 'N' | 'S';

export type IntersectionControl =
  | 'four-way-stop'
  | 'all-way-yield'
  | 'mini-roundabout'
  | 'smart-signal';

export type JaywalkChanneling =
  | 'none'
  | 'corner-barriers'
  | 'behind-car-chicanes'
  | 'porous-midblock';

/**
 * Parametric physical streetscape configuration around a 4-way intersection.
 * Every field maps to a real, buildable urban design modification.
 */
export interface EnvironmentConfig {
  /**
   * Crossing setback distance (meters) from the intersection corner throat.
   * 0 = traditional corner crosswalk directly in front of the vehicle stop bar.
   * 6..12 = setback crossing channel behind the 1st stopped vehicle's rear bumper.
   */
  crosswalkOffsetMeters: number;

  /**
   * How far forward the vehicle stop bar is pulled toward the intersection box (0..6 m)
   * when crossing is set back, creating a dedicated 1-car pocket ahead of the crossing.
   */
  stopLineAdvanceMeters: number;

  /**
   * Curb bulb-out / neckdown extension into the parking/shoulder buffer (0..2.4 m).
   * Shortens crossing width and improves driver-pedestrian sightlines.
   */
  curbExtensionMeters: number;

  /**
   * Raised center pedestrian refuge island width (0..2.4 m).
   * Enables safe 2-stage crossing (one opposing lane at a time).
   */
  refugeIslandWidthMeters: number;

  /**
   * Physical channeling barriers (planters, guardrails, staggered bollards)
   * modeled as Social Force Model (SFM) obstacle wall segments.
   */
  jaywalkChanneling: JaywalkChanneling;

  /**
   * Streetscape porosity / shared-space permissiveness (0..1).
   * Higher values allow pedestrians to opportunistically deviate from the marked
   * crosswalk to cross behind vehicles or through mid-block gaps.
   */
  jaywalkPermissiveness: number;

  /**
   * Rear-of-vehicle crossing guidance (0..1): visual markings, smart curb LEDs,
   * and rear-bumper crossing pockets encouraging pedestrians to slip behind
   * stopped or departing vehicles rather than stepping in front of them.
   */
  behindCarAwareness: number;

  /**
   * Physical traffic calming factor (0.65..1.0) multiplying base urban speed limit (13.4 m/s).
   * Represents raised tables, chicanes, or visual lane narrowing.
   */
  speedCalmingFactor: number;

  /**
   * Intersection right-of-way control rule.
   */
  intersectionControl: IntersectionControl;
}

export interface DemandConfig {
  /** Total vehicle arrival rate across all 4 approaches (vehicles / hour) */
  vehicleRatePerHour: number;
  /** Total pedestrian arrival rate across all 4 approaches (pedestrians / hour) */
  pedestrianRatePerHour: number;
  /** Deterministic PRNG seed for arrivals and agent attributes */
  seed: number;
  /** Episode duration in simulated seconds (used for headless benchmarks/optimization) */
  durationSeconds: number;
}

/** Canonical Treiber-Hennecke-Helbing (2000) IDM parameters */
export interface IDMParams {
  /** Base free-flow desired speed v0 (m/s), default 13.4 (~30 mph) */
  desiredSpeed: number;
  /** Safe time headway T (s), default 1.5 */
  timeHeadway: number;
  /** Minimum jam gap s0 (m), default 2.0 */
  minGap: number;
  /** Max comfortable acceleration a (m/s^2), default 1.4 */
  maxAccel: number;
  /** Comfortable deceleration b (m/s^2), default 2.0 */
  comfortableDecel: number;
  /** Emergency physical braking cap (m/s^2), default 8.0 */
  maxBrake: number;
  /** Acceleration exponent delta, default 4 */
  delta: number;
  /** Vehicle length (m), default 4.5 */
  length: number;
  /** Vehicle width (m), default 2.0 */
  width: number;
}

/** Canonical Helbing-Molnar (1995) / Helbing-Farkas-Vicsek (2000) SFM parameters */
export interface SFMParams {
  /** Mean pedestrian desired walking speed (m/s), Weidmann 1993: 1.34 */
  meanDesiredSpeed: number;
  /** Std dev of pedestrian desired speed (m/s), default 0.18 */
  speedStdDev: number;
  /** Velocity relaxation time tau (s), default 0.5 */
  relaxationTime: number;
  /** Pedestrian mass (kg), default 75 */
  mass: number;
  /** Pedestrian body radius (m), default 0.30 */
  radius: number;
  /** Social repulsion strength A_ped (N), default 220 */
  pedRepulsionA: number;
  /** Social repulsion range B_ped (m), default 0.35 */
  pedRepulsionB: number;
  /** Wall/barrier repulsion strength A_wall (N), default 450 */
  wallRepulsionA: number;
  /** Wall/barrier repulsion range B_wall (m), default 0.28 */
  wallRepulsionB: number;
  /** Vehicle avoidance repulsion strength A_veh (N), default 1400 */
  vehRepulsionA: number;
  /** Vehicle avoidance range B_veh (m), default 1.0 */
  vehRepulsionB: number;
  /** Body contact stiffness k (N/m), default 12000 */
  bodyStiffness: number;
}

export interface WallSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  kind: 'curb' | 'barrier' | 'planter';
}

export interface CrosswalkZone {
  /** Which approach arm this crossing spans */
  arm: Direction;
  /** Center position of crossing along the arm's longitudinal axis */
  center: Vec2;
  /** Width of the crossing stripe along the road axis */
  stripeWidth: number;
  /** Effective crossing length curb-to-curb */
  spanLength: number;
  /** Whether the crossing lies behind the vehicle stop line */
  isBehindStopLine: boolean;
  /** Exact longitudinal coordinate along the arm (signed) */
  armCoord: number;
}

export interface RefugeIsland {
  arm: Direction;
  x: number;
  y: number;
  width: number;
  length: number;
}

export interface CurbBulbOut {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface IntersectionGeometry {
  worldHalfExtent: number;
  laneWidth: number;
  curbBuffer: number;
  refugeWidth: number;
  /** Distance from road centerline to lane centerline */
  laneOffset: number;
  /** Outer edge of active travel lanes from centerline */
  travelHalfWidth: number;
  /** Full curb half-width away from bulb-outs */
  curbHalfWidth: number;
  /** Reduced curb half-width at bulb-out crossing zones */
  crossingCurbHalfWidth: number;
  /** Intersection box half-width */
  boxHalfWidth: number;
  /** Distance from origin to vehicle stop line (positive scalar) */
  stopLineDist: number;
  /** Distance from origin to marked crossing centerline (positive scalar) */
  crosswalkDist: number;
  /** Whether crosswalk sits upstream (behind) the stop bar */
  crosswalkBehindStopLine: boolean;
  /** Driver effective sightline distance to curb pedestrians (m) */
  sightlineDistance: number;
  crosswalks: CrosswalkZone[];
  refugeIslands: RefugeIsland[];
  bulbOuts: CurbBulbOut[];
  walls: WallSegment[];
}

export type VehicleStopState =
  | 'approaching'
  | 'stopped'
  | 'clearing'
  | 'exiting';

export interface Vehicle {
  id: number;
  dir: Direction;
  /** Position in world meters (center of vehicle) */
  pos: Vec2;
  /** Velocity vector in m/s */
  vel: Vec2;
  /** Scalar speed along heading (m/s) */
  speed: number;
  /** Scalar acceleration along heading (m/s^2) */
  accel: number;
  /** Unit heading vector */
  heading: Vec2;
  length: number;
  width: number;
  desiredSpeed: number;
  spawnTime: number;
  /** Distance traveled along corridor (m) */
  distanceTraveled: number;
  /** Time spent slowed/stopped specifically due to a pedestrian (s) */
  pedestrianDelayTime: number;
  /** Time spent waiting at stop sign/signal/queue (s) */
  controlDelayTime: number;
  /** Currently braking specifically because of a pedestrian ahead */
  yieldingToPed: boolean;
  stopState: VehicleStopState;
  stopArrivalTime: number | null;
  stopDwellTime: number;
  /** Tracks whether this vehicle has already experienced a hard brake event recently */
  hardBrakeCooldown: number;
  completed: boolean;
}

export type PedestrianCrossingStyle =
  | 'marked-front'
  | 'setback-behind'
  | 'opportunistic-behind-car'
  | 'opportunistic-midblock';

export type PedestrianPhase =
  | 'approaching-curb'
  | 'waiting-curb'
  | 'crossing-stage1'
  | 'waiting-refuge'
  | 'crossing-stage2'
  | 'exiting-sidewalk';

export interface Pedestrian {
  id: number;
  /** Approach arm being crossed */
  arm: Direction;
  /** +1 or -1 indicating which side of the road the pedestrian starts from */
  startSide: 1 | -1;
  pos: Vec2;
  vel: Vec2;
  /** Last applied SFM acceleration (useful for vector visualization) */
  force: Vec2;
  radius: number;
  desiredSpeed: number;
  spawnTime: number;
  /** Longitudinal coordinate along the arm where the pedestrian chose to cross */
  targetCrossCoord: number;
  /** Final sidewalk exit waypoint */
  exitTarget: Vec2;
  phase: PedestrianPhase;
  crossingStyle: PedestrianCrossingStyle;
  /** Whether this pedestrian chose a rear-of-vehicle gap during crossing */
  crossedBehindVehicle: boolean;
  /** Whether this pedestrian caused any vehicle to yield in front of it */
  delayedVehicle: boolean;
  /** Time spent waiting at curb or refuge island (s) */
  waitTime: number;
  /** Ideal straight-line free walk time (s) */
  idealWalkTime: number;
  /** Track active conflict cooldown to avoid double counting a single near-miss */
  conflictCooldown: number;
  completed: boolean;
}

export interface VisualEvent {
  id: number;
  kind: 'rear-pass' | 'near-miss' | 'hard-brake' | 'front-yield';
  pos: Vec2;
  time: number;
  label: string;
}

export interface SimMetrics {
  simTime: number;
  vehiclesSpawned: number;
  vehiclesCompleted: number;
  pedestriansSpawned: number;
  pedestriansCompleted: number;
  /** Mean instantaneous vehicle speed across active/completed vehicles (m/s) */
  meanVehicleSpeed: number;
  /** Normalized vehicle flow velocity ratio (meanVehicleSpeed / baseFreeFlowSpeed) */
  flowEfficiency: number;
  /** Mean total delay per completed vehicle above free-flow time (s) */
  meanVehicleDelay: number;
  /** Mean delay per vehicle attributable specifically to pedestrian yielding (s) */
  meanPedCausedVehicleDelay: number;
  /** Vehicle throughput extrapolated to vehicles / hour */
  vehicleThroughputPerHour: number;
  /** Mean crossing delay per completed pedestrian above free-walk time (s) */
  meanPedestrianDelay: number;
  /** Pedestrian throughput extrapolated to pedestrians / hour */
  pedestrianThroughputPerHour: number;
  /** Count of near-miss conflicts (TTC < 1.5s or PET < 0.9s) */
  nearMissCount: number;
  /** Count of severe conflicts (TTC < 0.6s) or physical collisions */
  severeConflictCount: number;
  /** Count of physical overlaps (collisions) */
  collisionCount: number;
  /** Count of emergency braking episodes (a < -4.5 m/s^2) */
  hardBrakeCount: number;
  /** Minimum observed TTC across the episode (seconds, capped at 10) */
  minObservedTTC: number;
  /** Count of crossings completed safely behind a vehicle with zero vehicle delay */
  behindCarCrossings: number;
  /** Count of crossings where pedestrian stepped in front of and delayed a vehicle */
  frontDelayCrossings: number;
  /** Share of crossings that were safe behind-car passes (0..1) */
  behindCarRatio: number;
  /** Composite Surrogate Safety Score (0..100) */
  safetyScore: number;
}

export interface ObjectiveWeights {
  /** Weight on vehicle velocity / flow efficiency (default 1.0) */
  vehicleVelocity: number;
  /** Weight on vehicle throughput (default 0.5) */
  vehicleThroughput: number;
  /** Weight on safety score (default 1.2) */
  safety: number;
  /** Penalty weight on pedestrian delay (default 0.45) */
  pedestrianDelay: number;
}

export interface EpisodeResult {
  config: EnvironmentConfig;
  demand: DemandConfig;
  metrics: SimMetrics;
  objectiveScore: number;
}

export interface CandidateEvaluation {
  id: number;
  generation: number;
  label?: string;
  config: EnvironmentConfig;
  /** Aggregated mean metrics across CRN evaluation seeds */
  metrics: SimMetrics;
  objectiveScore: number;
  isParetoOptimal: boolean;
}

export interface OptimizationProgress {
  generation: number;
  totalGenerations: number;
  evaluationsCompleted: number;
  totalEvaluations: number;
  bestCandidate: CandidateEvaluation;
  baselineCandidate: CandidateEvaluation;
  allCandidates: CandidateEvaluation[];
  paretoFrontier: CandidateEvaluation[];
  generationHistory: Array<{
    generation: number;
    bestScore: number;
    meanScore: number;
    bestVelocity: number;
    bestSafety: number;
  }>;
}

export interface OptimizationOptions {
  demand: DemandConfig;
  weights: ObjectiveWeights;
  populationSize: number;
  generations: number;
  /** Number of Common Random Number (CRN) seeds per candidate evaluation */
  seedsPerEval: number;
  /** Lock intersection control type during search, or allow optimizer to change it */
  lockIntersectionControl: boolean;
  fixedControl?: IntersectionControl;
  optimizerSeed: number;
}

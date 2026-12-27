import type { DemandConfig, EnvironmentConfig, ObjectiveWeights } from './types';

export interface EnvironmentPreset {
  id: string;
  name: string;
  shortName: string;
  description: string;
  config: EnvironmentConfig;
}

export const DEFAULT_DEMAND: DemandConfig = {
  vehicleRatePerHour: 680,
  pedestrianRatePerHour: 520,
  seed: 42,
  durationSeconds: 120,
};

export const DEFAULT_OBJECTIVE_WEIGHTS: ObjectiveWeights = {
  vehicleVelocity: 1.0,
  vehicleThroughput: 0.55,
  safety: 1.25,
  pedestrianDelay: 0.45,
};

export const ENVIRONMENT_PRESETS: EnvironmentPreset[] = [
  {
    id: 'baseline-4way',
    name: 'Standard 4-Way Stop (Baseline)',
    shortName: 'Baseline 4-Way',
    description:
      'Conventional corner crosswalks flush in front of vehicle stop bars, wide parking shoulders, no refuge islands, strict crosswalk compliance.',
    config: {
      crosswalkOffsetMeters: 0,
      stopLineAdvanceMeters: 0,
      curbExtensionMeters: 0,
      refugeIslandWidthMeters: 0,
      jaywalkChanneling: 'none',
      jaywalkPermissiveness: 0,
      behindCarAwareness: 0,
      speedCalmingFactor: 1.0,
      intersectionControl: 'four-way-stop',
    },
  },
  {
    id: 'unmodified-jaywalk',
    name: 'Unmodified Jaywalking (No Infrastructure)',
    shortName: 'Raw Jaywalk',
    description:
      'High jaywalking propensity on an unchanged street with parked-car curb occlusion, no refuge island, and no behind-car channeling.',
    config: {
      crosswalkOffsetMeters: 0,
      stopLineAdvanceMeters: 0,
      curbExtensionMeters: 0,
      refugeIslandWidthMeters: 0,
      jaywalkChanneling: 'none',
      jaywalkPermissiveness: 0.85,
      behindCarAwareness: 0.25,
      speedCalmingFactor: 1.0,
      intersectionControl: 'four-way-stop',
    },
  },
  {
    id: 'setback-behind-car',
    name: 'Set-Back Behind-Car Crossings',
    shortName: 'Set-Back Crossing',
    description:
      'Advances vehicle stop bars to the intersection throat and shifts crossings ~7m upstream behind Car #1, eliminating front-of-hood blocking.',
    config: {
      crosswalkOffsetMeters: 7.2,
      stopLineAdvanceMeters: 4.5,
      curbExtensionMeters: 1.2,
      refugeIslandWidthMeters: 0,
      jaywalkChanneling: 'corner-barriers',
      jaywalkPermissiveness: 0.35,
      behindCarAwareness: 0.8,
      speedCalmingFactor: 0.96,
      intersectionControl: 'four-way-stop',
    },
  },
  {
    id: 'safe-jaywalk-engineered',
    name: 'Engineered Safe-Jaywalk Streetscape',
    shortName: 'Safe-Jaywalk (4-Way)',
    description:
      'Combines set-back behind-car crossing pockets, curb bulb-outs (clear sightlines + 35% shorter crossing), raised 2-stage center refuge islands, and rear-bumper guidance.',
    config: {
      crosswalkOffsetMeters: 6.5,
      stopLineAdvanceMeters: 5.0,
      curbExtensionMeters: 2.1,
      refugeIslandWidthMeters: 1.5,
      jaywalkChanneling: 'corner-barriers',
      jaywalkPermissiveness: 0.65,
      behindCarAwareness: 0.92,
      speedCalmingFactor: 0.98,
      intersectionControl: 'four-way-stop',
    },
  },
  {
    id: 'roundabout-safe-jaywalk',
    name: 'Mini-Roundabout + Set-Back Refuge Crossings',
    shortName: 'Mini-Roundabout',
    description:
      'Replaces full-stop dwell with continuous mini-roundabout yield plus set-back 2-stage refuge crossings and bulb-outs.',
    config: {
      crosswalkOffsetMeters: 8.5,
      stopLineAdvanceMeters: 4.0,
      curbExtensionMeters: 2.1,
      refugeIslandWidthMeters: 1.7,
      jaywalkChanneling: 'behind-car-chicanes',
      jaywalkPermissiveness: 0.5,
      behindCarAwareness: 0.9,
      speedCalmingFactor: 0.9,
      intersectionControl: 'mini-roundabout',
    },
  },
  {
    id: 'smart-signal-refuge',
    name: 'Fixed Signal + Bulb-Outs & Refuge',
    shortName: 'Signal + Refuge',
    description:
      'Alternating EW/NS signal phases paired with curb extensions and raised center refuge islands.',
    config: {
      crosswalkOffsetMeters: 6.5,
      stopLineAdvanceMeters: 3.5,
      curbExtensionMeters: 1.9,
      refugeIslandWidthMeters: 1.5,
      jaywalkChanneling: 'corner-barriers',
      jaywalkPermissiveness: 0.3,
      behindCarAwareness: 0.7,
      speedCalmingFactor: 0.95,
      intersectionControl: 'smart-signal',
    },
  },
];

export function getPresetById(id: string): EnvironmentPreset {
  return ENVIRONMENT_PRESETS.find((p) => p.id === id) ?? ENVIRONMENT_PRESETS[0]!;
}

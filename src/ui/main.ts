import {
  computeObjectiveScore,
  runHeadlessEpisode,
  SIM_DT,
  TrafficSimulation,
} from '../sim/engine';
import {
  DEFAULT_DEMAND,
  DEFAULT_OBJECTIVE_WEIGHTS,
  ENVIRONMENT_PRESETS,
  getPresetById,
} from '../sim/presets';
import type {
  CandidateEvaluation,
  DemandConfig,
  EnvironmentConfig,
  IntersectionControl,
  JaywalkChanneling,
  ObjectiveWeights,
  OptimizationOptions,
  OptimizationProgress,
} from '../sim/types';
import { renderConvergenceChart, renderParetoChart } from './charts';
import type { OptimizerWorkerResponse } from './optimizer.worker';
import { renderSimulation } from './renderer';

// ---------------------------------------------------------------------------
// Application State
// ---------------------------------------------------------------------------
let activePresetId = 'safe-jaywalk-engineered';
let activeConfig: EnvironmentConfig = {
  ...getPresetById('safe-jaywalk-engineered').config,
};
const baselineConfig: EnvironmentConfig = {
  ...getPresetById('baseline-4way').config,
};
let demand: DemandConfig = { ...DEFAULT_DEMAND };
let weights: ObjectiveWeights = { ...DEFAULT_OBJECTIVE_WEIGHTS };

let isPlaying = true;
let speedMultiplier = 2;
let splitMode = true;
let showBadges = true;
let showSightlines = false;
let showForces = false;

let simBaseline = new TrafficSimulation(baselineConfig, demand);
let simActive = new TrafficSimulation(activeConfig, demand);
let latestOptProgress: OptimizationProgress | null = null;
let optWorker: Worker | null = null;

// ---------------------------------------------------------------------------
// DOM References
// ---------------------------------------------------------------------------
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const canvasBaseline = el<HTMLCanvasElement>('canvas-baseline');
const canvasActive = el<HTMLCanvasElement>('canvas-active');
const canvasGrid = el<HTMLDivElement>('canvas-grid');

const btnPlay = el<HTMLButtonElement>('btn-play');
const btnReset = el<HTMLButtonElement>('btn-reset');
const selSpeed = el<HTMLSelectElement>('sel-speed');
const btnModeAB = el<HTMLButtonElement>('btn-mode-ab');
const btnModeSingle = el<HTMLButtonElement>('btn-mode-single');

const chkBadges = el<HTMLInputElement>('chk-badges');
const chkSightlines = el<HTMLInputElement>('chk-sightlines');
const chkForces = el<HTMLInputElement>('chk-forces');

const presetButtonsHost = el<HTMLDivElement>('preset-buttons');
const presetDesc = el<HTMLParagraphElement>('preset-desc');

const ctrlControl = el<HTMLSelectElement>('ctrl-control');
const ctrlChanneling = el<HTMLSelectElement>('ctrl-channeling');
const ctrlOffset = el<HTMLInputElement>('ctrl-offset');
const ctrlAdvance = el<HTMLInputElement>('ctrl-advance');
const ctrlBulb = el<HTMLInputElement>('ctrl-bulb');
const ctrlRefuge = el<HTMLInputElement>('ctrl-refuge');
const ctrlPermissive = el<HTMLInputElement>('ctrl-permissive');
const ctrlBehind = el<HTMLInputElement>('ctrl-behind');
const ctrlCalming = el<HTMLInputElement>('ctrl-calming');

const ctrlVehRate = el<HTMLInputElement>('ctrl-veh-rate');
const ctrlPedRate = el<HTMLInputElement>('ctrl-ped-rate');
const ctrlSeed = el<HTMLInputElement>('ctrl-seed');
const btnRandSeed = el<HTMLButtonElement>('btn-rand-seed');

const btnRunOpt = el<HTMLButtonElement>('btn-run-opt');
const btnLoadWinner = el<HTMLButtonElement>('btn-load-winner');
const optStatus = el<HTMLDivElement>('opt-status');
const optProgressBar = el<HTMLDivElement>('opt-progress-bar');
const paretoChartHost = el<HTMLDivElement>('pareto-chart');
const convergenceChartHost = el<HTMLDivElement>('convergence-chart');
const optDiffTableHost = el<HTMLDivElement>('opt-diff-table');
const optWinnerBadge = el<HTMLSpanElement>('opt-winner-badge');

const btnRunBench = el<HTMLButtonElement>('btn-run-bench');
const benchMatrixHost = el<HTMLDivElement>('bench-matrix-host');
const reproJsonBox = el<HTMLTextAreaElement>('repro-json');
const curlSnippet = el<HTMLPreElement>('curl-snippet');
const btnCopyJson = el<HTMLButtonElement>('btn-copy-json');
const btnApplyJson = el<HTMLButtonElement>('btn-apply-json');

// ---------------------------------------------------------------------------
// Simulation Lifecycle & Sync
// ---------------------------------------------------------------------------
function restartSimulations(): void {
  simBaseline = new TrafficSimulation(baselineConfig, demand);
  simActive = new TrafficSimulation(activeConfig, demand);
  // Warm up 4 seconds so intersection has immediate live traffic on screen
  for (let i = 0; i < Math.round(4.0 / SIM_DT); i++) {
    simBaseline.step(SIM_DT, true);
    simActive.step(SIM_DT, true);
  }
  updateReproExports();
  updateKPIs();
}

function syncControlsFromConfig(): void {
  ctrlControl.value = activeConfig.intersectionControl;
  ctrlChanneling.value = activeConfig.jaywalkChanneling;
  ctrlOffset.value = String(activeConfig.crosswalkOffsetMeters);
  ctrlAdvance.value = String(activeConfig.stopLineAdvanceMeters);
  ctrlBulb.value = String(activeConfig.curbExtensionMeters);
  ctrlRefuge.value = String(activeConfig.refugeIslandWidthMeters);
  ctrlPermissive.value = String(activeConfig.jaywalkPermissiveness);
  ctrlBehind.value = String(activeConfig.behindCarAwareness);
  ctrlCalming.value = String(activeConfig.speedCalmingFactor);

  el('val-offset').textContent = `${activeConfig.crosswalkOffsetMeters.toFixed(1)} m`;
  el('val-advance').textContent = `${activeConfig.stopLineAdvanceMeters.toFixed(1)} m`;
  el('val-bulb').textContent = `${activeConfig.curbExtensionMeters.toFixed(2)} m`;
  el('val-refuge').textContent = `${activeConfig.refugeIslandWidthMeters.toFixed(1)} m`;
  el('val-permissive').textContent = activeConfig.jaywalkPermissiveness.toFixed(2);
  el('val-behind').textContent = activeConfig.behindCarAwareness.toFixed(2);
  el('val-calming').textContent = `${activeConfig.speedCalmingFactor.toFixed(2)}×`;

  el('val-veh-rate').textContent = `${demand.vehicleRatePerHour} /hr`;
  el('val-ped-rate').textContent = `${demand.pedestrianRatePerHour} /hr`;
  ctrlVehRate.value = String(demand.vehicleRatePerHour);
  ctrlPedRate.value = String(demand.pedestrianRatePerHour);
  ctrlSeed.value = String(demand.seed);

  presetButtonsHost.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.preset === activePresetId);
  });
}

function readConfigFromControls(): void {
  activePresetId = 'custom';
  activeConfig = {
    intersectionControl: ctrlControl.value as IntersectionControl,
    jaywalkChanneling: ctrlChanneling.value as JaywalkChanneling,
    crosswalkOffsetMeters: Number(ctrlOffset.value),
    stopLineAdvanceMeters: Number(ctrlAdvance.value),
    curbExtensionMeters: Number(ctrlBulb.value),
    refugeIslandWidthMeters: Number(ctrlRefuge.value),
    jaywalkPermissiveness: Number(ctrlPermissive.value),
    behindCarAwareness: Number(ctrlBehind.value),
    speedCalmingFactor: Number(ctrlCalming.value),
  };
  presetDesc.textContent =
    'Custom streetscape modification — synchronized on identical seeded arrivals against Baseline.';
  syncControlsFromConfig();
  restartSimulations();
}

function renderPresetButtons(): void {
  presetButtonsHost.innerHTML = ENVIRONMENT_PRESETS.map(
    (p) =>
      `<button class="preset-btn ${p.id === activePresetId ? 'active' : ''}" data-preset="${p.id}">${p.shortName}</button>`
  ).join('');

  presetButtonsHost.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = getPresetById(btn.dataset.preset ?? 'baseline-4way');
      activePresetId = preset.id;
      activeConfig = { ...preset.config };
      presetDesc.textContent = preset.description;
      syncControlsFromConfig();
      restartSimulations();
    });
  });
  presetDesc.textContent = getPresetById(activePresetId).description;
}

function formatDelta(
  activeVal: number,
  baseVal: number,
  unit: string,
  higherIsBetter: boolean,
  asPercent = false
): { text: string; cls: string } {
  const diff = activeVal - baseVal;
  const pct = Math.abs(baseVal) > 1e-4 ? (diff / baseVal) * 100 : 0;
  const good = higherIsBetter ? diff >= 0 : diff <= 0;
  const sign = diff >= 0 ? '+' : '';
  const text = asPercent
    ? `${sign}${pct.toFixed(1)}% vs Baseline`
    : `${sign}${diff.toFixed(2)}${unit} vs Baseline`;
  return {
    text,
    cls: Math.abs(diff) < 0.02 ? '' : good ? 'delta-good' : 'delta-bad',
  };
}

function updateKPIs(): void {
  const mA = simActive.getMetrics();
  const mB = simBaseline.getMetrics();
  const scoreA = computeObjectiveScore(mA, demand, weights);
  const scoreB = computeObjectiveScore(mB, demand, weights);

  el('kpi-vel').textContent = `${mA.meanVehicleSpeed.toFixed(2)} m/s`;
  const dVel = formatDelta(mA.meanVehicleSpeed, mB.meanVehicleSpeed, ' m/s', true, true);
  const elVelDelta = el('kpi-vel-delta');
  elVelDelta.textContent = dVel.text;
  elVelDelta.className = `kpi-delta ${dVel.cls}`;

  el('kpi-ped-car-delay').textContent = `${mA.meanPedCausedVehicleDelay.toFixed(2)}s`;
  const dPedCar = formatDelta(
    mA.meanPedCausedVehicleDelay,
    mB.meanPedCausedVehicleDelay,
    's',
    false
  );
  const elPedCarDelta = el('kpi-ped-car-delay-delta');
  elPedCarDelta.textContent = dPedCar.text;
  elPedCarDelta.className = `kpi-delta ${dPedCar.cls}`;

  el('kpi-safety').textContent = `${mA.safetyScore.toFixed(1)} / 100`;
  const elSafDelta = el('kpi-safety-delta');
  elSafDelta.textContent = `NearMiss: ${mA.nearMissCount} · HardBrk: ${mA.hardBrakeCount}`;
  elSafDelta.className = `kpi-delta ${mA.safetyScore >= 90 ? 'delta-good' : mA.safetyScore < 75 ? 'delta-bad' : ''}`;

  el('kpi-rear-pass').textContent = `${(mA.behindCarRatio * 100).toFixed(0)}%`;
  const elRearDelta = el('kpi-rear-pass-delta');
  elRearDelta.textContent = `${mA.behindCarCrossings} rear vs ${mA.frontDelayCrossings} front`;
  elRearDelta.className = `kpi-delta ${mA.behindCarRatio >= 0.5 ? 'delta-good' : ''}`;

  el('kpi-ped-wait').textContent = `${mA.meanPedestrianDelay.toFixed(1)}s`;
  const dWait = formatDelta(mA.meanPedestrianDelay, mB.meanPedestrianDelay, 's', false);
  const elWaitDelta = el('kpi-ped-wait-delta');
  elWaitDelta.textContent = dWait.text;
  elWaitDelta.className = `kpi-delta ${dWait.cls}`;

  el('kpi-score').textContent = scoreA.toFixed(1);
  const dScore = formatDelta(scoreA, scoreB, ' pts', true);
  const elScoreDelta = el('kpi-score-delta');
  elScoreDelta.textContent = dScore.text;
  elScoreDelta.className = `kpi-delta ${dScore.cls}`;
}

// ---------------------------------------------------------------------------
// Optimizer Integration (Web Worker)
// ---------------------------------------------------------------------------
function explainModification(key: keyof EnvironmentConfig, val: unknown): string {
  switch (key) {
    case 'crosswalkOffsetMeters':
      return Number(val) >= 3
        ? 'Shifts pedestrian channel upstream behind Car #1 rear bumper so stop-bar departures face zero hood blocking.'
        : 'Keeps crossing near corner (pairs with porous behind-car stepping & bulb-outs).';
    case 'stopLineAdvanceMeters':
      return 'Pulls vehicle stop line closer to intersection throat to create a clean 1-car pocket ahead of crossings.';
    case 'curbExtensionMeters':
      return 'Reclaims parking buffer to cut roadway exposure width by up to 35% and remove parked-car sightline occlusion.';
    case 'refugeIslandWidthMeters':
      return Number(val) >= 0.7
        ? 'Enables safe 2-stage single-lane crossing so pedestrians slip behind Car #1 without waiting for both directions.'
        : 'Single-stage curb-to-curb crossing.';
    case 'jaywalkChanneling':
      return 'Physical SFM guardrails / planters funneling crossings away from high-conflict nose zones.';
    case 'jaywalkPermissiveness':
      return 'Streetscape porosity allowing opportunistic behind-vehicle crossings rather than forced long detours.';
    case 'behindCarAwareness':
      return 'Road markings & curb cues guiding pedestrians to cross safely behind stopped/departing vehicles.';
    case 'speedCalmingFactor':
      return 'Reduces approach free-flow speed slightly to shrink braking distance and boost TTC safety margins.';
    case 'intersectionControl':
      return 'Intersection right-of-way server discipline governing vehicle dwell & throughput.';
  }
}

function renderOptimizerDiff(progress: OptimizationProgress): void {
  const base = progress.baselineCandidate;
  const best = progress.bestCandidate;
  const velGainPct =
    ((best.metrics.meanVehicleSpeed - base.metrics.meanVehicleSpeed) /
      Math.max(0.1, base.metrics.meanVehicleSpeed)) *
    100;

  optWinnerBadge.textContent = `Score ${best.objectiveScore.toFixed(1)} (${velGainPct >= 0 ? '+' : ''}${velGainPct.toFixed(1)}% Vel · Safety ${best.metrics.safetyScore.toFixed(1)})`;

  const keys: Array<{ key: keyof EnvironmentConfig; label: string }> = [
    { key: 'crosswalkOffsetMeters', label: 'Crosswalk Setback (m)' },
    { key: 'stopLineAdvanceMeters', label: 'Stop-Bar Advance (m)' },
    { key: 'curbExtensionMeters', label: 'Curb Bulb-Out (m)' },
    { key: 'refugeIslandWidthMeters', label: 'Center Refuge Island (m)' },
    { key: 'jaywalkChanneling', label: 'SFM Channeling' },
    { key: 'jaywalkPermissiveness', label: 'Jaywalk Permissiveness' },
    { key: 'behindCarAwareness', label: 'Behind-Car Guidance' },
    { key: 'speedCalmingFactor', label: 'Speed Calming Factor' },
    { key: 'intersectionControl', label: 'Intersection Control' },
  ];

  optDiffTableHost.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Environment Parameter</th>
          <th>Baseline 4-Way</th>
          <th>Optimal Discovered</th>
          <th>Physical Mechanism</th>
        </tr>
      </thead>
      <tbody>
        ${keys
          .map(
            ({ key, label }) => `
            <tr>
              <td><strong>${label}</strong></td>
              <td class="num">${String(base.config[key])}</td>
              <td class="num" style="color:#34d399;font-weight:700">${String(best.config[key])}</td>
              <td style="color:#94a3b8">${explainModification(key, best.config[key])}</td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
}

function loadCandidateIntoLiveSim(cand: CandidateEvaluation, switchToSimTab: boolean): void {
  activePresetId = 'custom';
  activeConfig = { ...cand.config };
  presetDesc.textContent = `Loaded candidate #${cand.id} (Gen ${cand.generation}) — Score ${cand.objectiveScore.toFixed(1)}, Vel ${cand.metrics.meanVehicleSpeed.toFixed(2)} m/s, Safety ${cand.metrics.safetyScore.toFixed(1)}.`;
  syncControlsFromConfig();
  restartSimulations();
  if (switchToSimTab) {
    switchTab('sim');
    splitMode = true;
    canvasGrid.className = 'canvas-grid split';
    btnModeAB.classList.add('active');
    btnModeSingle.classList.remove('active');
  }
}

function startOptimizer(): void {
  if (optWorker) {
    optWorker.terminate();
    optWorker = null;
  }

  const lockControl = el<HTMLInputElement>('opt-lock-control').checked;
  const optWeights: ObjectiveWeights = {
    vehicleVelocity: Number(el<HTMLInputElement>('opt-w-vel').value),
    vehicleThroughput: 0.55,
    safety: Number(el<HTMLInputElement>('opt-w-safety').value),
    pedestrianDelay: Number(el<HTMLInputElement>('opt-w-ped').value),
  };
  weights = { ...optWeights };

  const options: OptimizationOptions = {
    demand: { ...demand, durationSeconds: 90 },
    weights: optWeights,
    populationSize: Math.max(8, Math.min(32, Number(el<HTMLInputElement>('opt-pop').value) || 14)),
    generations: Math.max(2, Math.min(16, Number(el<HTMLInputElement>('opt-gens').value) || 6)),
    seedsPerEval: Math.max(1, Math.min(5, Number(el<HTMLInputElement>('opt-seeds').value) || 2)),
    lockIntersectionControl: lockControl,
    fixedControl: 'four-way-stop',
    optimizerSeed: (demand.seed * 31 + 2026) >>> 0,
  };

  btnRunOpt.disabled = true;
  btnLoadWinner.disabled = true;
  optProgressBar.style.width = '5%';
  optStatus.textContent = 'Launching evolutionary search in background Web Worker...';

  optWorker = new Worker(new URL('./optimizer.worker.ts', import.meta.url), {
    type: 'module',
  });

  optWorker.onmessage = (event: MessageEvent<OptimizerWorkerResponse>) => {
    const msg = event.data;
    if (msg.type === 'error') {
      optStatus.textContent = `Optimizer error: ${msg.error}`;
      btnRunOpt.disabled = false;
      return;
    }

    if (msg.progress) {
      latestOptProgress = msg.progress;
      const pct = Math.min(
        100,
        Math.round((msg.progress.evaluationsCompleted / msg.progress.totalEvaluations) * 100)
      );
      optProgressBar.style.width = `${pct}%`;
      optStatus.textContent = `Gen ${msg.progress.generation}/${msg.progress.totalGenerations} · ${msg.progress.evaluationsCompleted} candidates · Best Score ${msg.progress.bestCandidate.objectiveScore.toFixed(1)} (Vel ${msg.progress.bestCandidate.metrics.meanVehicleSpeed.toFixed(2)} m/s, Safety ${msg.progress.bestCandidate.metrics.safetyScore.toFixed(1)})`;

      renderParetoChart(paretoChartHost, msg.progress, (cand) =>
        loadCandidateIntoLiveSim(cand, true)
      );
      renderConvergenceChart(convergenceChartHost, msg.progress);
      renderOptimizerDiff(msg.progress);
    }

    if (msg.type === 'done') {
      btnRunOpt.disabled = false;
      btnLoadWinner.disabled = false;
      optProgressBar.style.width = '100%';
    }
  };

  optWorker.postMessage({ type: 'start', options });
}

// ---------------------------------------------------------------------------
// Reproducibility & Preset Matrix
// ---------------------------------------------------------------------------
function updateReproExports(): void {
  const payload = {
    config: activeConfig,
    demand,
    weights,
  };
  reproJsonBox.value = JSON.stringify(payload, null, 2);

  const origin = window.location.origin.startsWith('http')
    ? window.location.origin
    : 'https://traffic-sim.jkeys.dev';
  curlSnippet.textContent = `curl -s -X POST ${origin}/api/benchmark \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(payload)}'`;
}

function runPresetMatrix(): void {
  btnRunBench.disabled = true;
  btnRunBench.textContent = 'Running...';

  window.setTimeout(() => {
    const rows = ENVIRONMENT_PRESETS.map((preset) => {
      const res = runHeadlessEpisode(preset.config, demand, weights);
      return { preset, res };
    });

    const baseVel = rows[0]!.res.metrics.meanVehicleSpeed;
    benchMatrixHost.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Streetscape Preset</th>
            <th>Score <button type="button" class="help-tip" data-tip-title="Composite Fitness" data-tip="Weighted multi-objective score combining velocity, throughput, and safety minus pedestrian delay and conflict penalties." aria-label="Explain Score">?</button></th>
            <th>Veh Vel (m/s) <button type="button" class="help-tip" data-tip-title="Mean Vehicle Velocity" data-tip="Average speed of vehicles across the corridor, with percentage delta relative to the Standard 4-Way Stop Baseline." aria-label="Explain Vehicle Velocity">?</button></th>
            <th>Ped Delay/Car <button type="button" class="help-tip" data-tip-title="Pedestrian-Caused Vehicle Delay" data-tip="Average extra seconds per vehicle spent yielding specifically to pedestrians ahead (excluding normal stop-sign dwell)." aria-label="Explain Ped Delay per Car">?</button></th>
            <th>Ped Wait <button type="button" class="help-tip" data-tip-title="Mean Pedestrian Delay" data-tip="Average extra seconds per pedestrian above ideal straight-line walking time." aria-label="Explain Pedestrian Wait">?</button></th>
            <th>Safety <button type="button" class="help-tip" data-tip-title="Surrogate Safety Score (0–100)" data-tip="Penalizes TTC near-misses (<1.5s), severe conflicts (<0.65s), pedestrian-triggered hard braking, and collisions." aria-label="Explain Safety Score">?</button></th>
            <th>Rear-Pass <button type="button" class="help-tip" data-tip-title="Rear-of-Car Safe Pass Rate" data-tip="Share of crossings completed behind a vehicle without forcing a driver to yield." aria-label="Explain Rear-Pass Rate">?</button></th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(({ preset, res }) => {
              const m = res.metrics;
              const velPct = ((m.meanVehicleSpeed - baseVel) / Math.max(0.1, baseVel)) * 100;
              return `
                <tr>
                  <td><strong>${preset.shortName}</strong></td>
                  <td class="num" style="color:#38bdf8;font-weight:700">${res.objectiveScore.toFixed(1)}</td>
                  <td class="num">${m.meanVehicleSpeed.toFixed(2)} <span style="color:${velPct >= 0 ? '#34d399' : '#fb7185'}">(${velPct >= 0 ? '+' : ''}${velPct.toFixed(0)}%)</span></td>
                  <td class="num">${m.meanPedCausedVehicleDelay.toFixed(2)}s</td>
                  <td class="num">${m.meanPedestrianDelay.toFixed(1)}s</td>
                  <td class="num" style="color:${m.safetyScore >= 90 ? '#34d399' : m.safetyScore < 78 ? '#fb7185' : '#f59e0b'}">${m.safetyScore.toFixed(1)}</td>
                  <td class="num">${(m.behindCarRatio * 100).toFixed(0)}%</td>
                </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    `;

    btnRunBench.disabled = false;
    btnRunBench.textContent = 'Run All 6 Presets';
  }, 20);
}

// ---------------------------------------------------------------------------
// Tab Navigation & Event Wiring
// ---------------------------------------------------------------------------
function switchTab(tabId: 'sim' | 'optimizer' | 'spec'): void {
  document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll<HTMLElement>('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabId}`);
  });
}

document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    switchTab((btn.dataset.tab as 'sim' | 'optimizer' | 'spec') ?? 'sim');
  });
});

btnPlay.addEventListener('click', () => {
  isPlaying = !isPlaying;
  btnPlay.textContent = isPlaying ? 'Pause' : 'Play';
});

btnReset.addEventListener('click', restartSimulations);

selSpeed.addEventListener('change', () => {
  speedMultiplier = Number(selSpeed.value) || 2;
});

btnModeAB.addEventListener('click', () => {
  splitMode = true;
  canvasGrid.className = 'canvas-grid split';
  btnModeAB.classList.add('active');
  btnModeSingle.classList.remove('active');
});

btnModeSingle.addEventListener('click', () => {
  splitMode = false;
  canvasGrid.className = 'canvas-grid single';
  btnModeSingle.classList.add('active');
  btnModeAB.classList.remove('active');
});

chkBadges.addEventListener('change', () => (showBadges = chkBadges.checked));
chkSightlines.addEventListener('change', () => (showSightlines = chkSightlines.checked));
chkForces.addEventListener('change', () => (showForces = chkForces.checked));

[
  ctrlControl,
  ctrlChanneling,
  ctrlOffset,
  ctrlAdvance,
  ctrlBulb,
  ctrlRefuge,
  ctrlPermissive,
  ctrlBehind,
  ctrlCalming,
].forEach((input) => input.addEventListener('input', readConfigFromControls));

ctrlVehRate.addEventListener('input', () => {
  demand.vehicleRatePerHour = Number(ctrlVehRate.value);
  syncControlsFromConfig();
  restartSimulations();
});

ctrlPedRate.addEventListener('input', () => {
  demand.pedestrianRatePerHour = Number(ctrlPedRate.value);
  syncControlsFromConfig();
  restartSimulations();
});

ctrlSeed.addEventListener('change', () => {
  demand.seed = Math.max(1, Math.floor(Number(ctrlSeed.value) || 42));
  syncControlsFromConfig();
  restartSimulations();
});

btnRandSeed.addEventListener('click', () => {
  demand.seed = Math.floor(1 + Math.random() * 99999);
  syncControlsFromConfig();
  restartSimulations();
});

['opt-w-vel', 'opt-w-safety', 'opt-w-ped'].forEach((id) => {
  const inp = el<HTMLInputElement>(id);
  inp.addEventListener('input', () => {
    el(`val-${id}`).textContent = Number(inp.value).toFixed(2);
  });
});

btnRunOpt.addEventListener('click', startOptimizer);
btnLoadWinner.addEventListener('click', () => {
  if (latestOptProgress) {
    loadCandidateIntoLiveSim(latestOptProgress.bestCandidate, true);
  }
});

btnRunBench.addEventListener('click', runPresetMatrix);

btnCopyJson.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(reproJsonBox.value);
    btnCopyJson.textContent = 'Copied!';
    setTimeout(() => (btnCopyJson.textContent = 'Copy JSON'), 1400);
  } catch {
    reproJsonBox.select();
  }
});

btnApplyJson.addEventListener('click', () => {
  try {
    const parsed = JSON.parse(reproJsonBox.value) as {
      config?: Partial<EnvironmentConfig>;
      demand?: Partial<DemandConfig>;
      weights?: Partial<ObjectiveWeights>;
    };
    if (parsed.config) activeConfig = { ...activeConfig, ...parsed.config };
    if (parsed.demand) demand = { ...demand, ...parsed.demand };
    if (parsed.weights) weights = { ...weights, ...parsed.weights };
    activePresetId = 'custom';
    syncControlsFromConfig();
    restartSimulations();
    switchTab('sim');
  } catch {
    alert('Invalid JSON configuration.');
  }
});

// ---------------------------------------------------------------------------
// Main 60 FPS Animation Loop (Fixed-Timestep Physics Accumulator)
// ---------------------------------------------------------------------------
let lastFrameTs = performance.now();
let accumulator = 0;
let kpiTimer = 0;

function tickLoop(now: number): void {
  const realDt = Math.min(0.08, (now - lastFrameTs) / 1000);
  lastFrameTs = now;

  if (isPlaying) {
    accumulator += realDt * speedMultiplier;
    let substeps = 0;
    while (accumulator >= SIM_DT && substeps < 12) {
      simBaseline.step(SIM_DT, true);
      simActive.step(SIM_DT, true);
      accumulator -= SIM_DT;
      substeps++;
    }
    kpiTimer += realDt;
    if (kpiTimer >= 0.25) {
      updateKPIs();
      kpiTimer = 0;
    }
  }

  if (splitMode) {
    const mB = simBaseline.getMetrics();
    renderSimulation(canvasBaseline, simBaseline, {
      showForces,
      showSightlines,
      showBadges,
      title: 'A · Baseline 4-Way Stop',
      subtitle: `Vel ${mB.meanVehicleSpeed.toFixed(2)} m/s · Safety ${mB.safetyScore.toFixed(0)} · Rear ${(mB.behindCarRatio * 100).toFixed(0)}%`,
    });
  }

  const mA = simActive.getMetrics();
  const activeTitle =
    activePresetId === 'custom'
      ? 'B · Modified / Optimized Streetscape'
      : `B · ${getPresetById(activePresetId).shortName}`;
  renderSimulation(canvasActive, simActive, {
    showForces,
    showSightlines,
    showBadges,
    title: splitMode ? activeTitle : activeTitle.replace(/^B · /, ''),
    subtitle: `Vel ${mA.meanVehicleSpeed.toFixed(2)} m/s · Safety ${mA.safetyScore.toFixed(0)} · Rear ${(mA.behindCarRatio * 100).toFixed(0)}%`,
  });

  requestAnimationFrame(tickLoop);
}

// ---------------------------------------------------------------------------
// Smart Viewport-Clamped Help Tooltips (Hover, Keyboard Focus & Mobile Tap)
// ---------------------------------------------------------------------------
const tooltipEl = el<HTMLDivElement>('global-tooltip');
const tooltipTitleEl = el<HTMLDivElement>('global-tooltip-title');
const tooltipBodyEl = el<HTMLDivElement>('global-tooltip-body');
let activeTipTrigger: HTMLElement | null = null;

function positionTooltip(trigger: HTMLElement): void {
  const rect = trigger.getBoundingClientRect();
  const margin = 10;
  const tipRect = tooltipEl.getBoundingClientRect();

  let left = rect.left + rect.width / 2 - tipRect.width / 2;
  left = Math.max(margin, Math.min(window.innerWidth - tipRect.width - margin, left));

  let top = rect.top - tipRect.height - 8;
  if (top < margin) {
    top = rect.bottom + 8;
  }
  top = Math.max(margin, Math.min(window.innerHeight - tipRect.height - margin, top));

  tooltipEl.style.left = `${Math.round(left)}px`;
  tooltipEl.style.top = `${Math.round(top)}px`;
}

function showTooltip(trigger: HTMLElement): void {
  const body = trigger.dataset.tip;
  if (!body) return;

  if (activeTipTrigger && activeTipTrigger !== trigger) {
    activeTipTrigger.setAttribute('aria-expanded', 'false');
  }
  activeTipTrigger = trigger;
  trigger.setAttribute('aria-expanded', 'true');

  const title = trigger.dataset.tipTitle ?? '';
  tooltipTitleEl.textContent = title;
  tooltipTitleEl.style.display = title ? 'block' : 'none';
  tooltipBodyEl.textContent = body;

  tooltipEl.setAttribute('aria-hidden', 'false');
  tooltipEl.classList.add('visible');
  positionTooltip(trigger);
}

function hideTooltip(): void {
  if (activeTipTrigger) {
    activeTipTrigger.setAttribute('aria-expanded', 'false');
    activeTipTrigger = null;
  }
  tooltipEl.setAttribute('aria-hidden', 'true');
  tooltipEl.classList.remove('visible');
}

function initHelpTooltips(): void {
  document.addEventListener('mouseover', (e) => {
    const trigger = (e.target as HTMLElement | null)?.closest<HTMLElement>('.help-tip');
    if (trigger) showTooltip(trigger);
  });

  document.addEventListener('mouseout', (e) => {
    const trigger = (e.target as HTMLElement | null)?.closest<HTMLElement>('.help-tip');
    if (trigger && trigger === activeTipTrigger) hideTooltip();
  });

  document.addEventListener('focusin', (e) => {
    const trigger = (e.target as HTMLElement | null)?.closest<HTMLElement>('.help-tip');
    if (trigger) showTooltip(trigger);
  });

  document.addEventListener('focusout', (e) => {
    const trigger = (e.target as HTMLElement | null)?.closest<HTMLElement>('.help-tip');
    if (trigger && trigger === activeTipTrigger) hideTooltip();
  });

  document.addEventListener('click', (e) => {
    const trigger = (e.target as HTMLElement | null)?.closest<HTMLElement>('.help-tip');
    if (trigger) {
      e.preventDefault();
      e.stopPropagation();
      if (activeTipTrigger === trigger && tooltipEl.classList.contains('visible')) {
        hideTooltip();
      } else {
        showTooltip(trigger);
      }
    } else if (activeTipTrigger) {
      hideTooltip();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideTooltip();
  });

  window.addEventListener('scroll', hideTooltip, { passive: true });
  window.addEventListener('resize', () => {
    if (activeTipTrigger) positionTooltip(activeTipTrigger);
  });
}

function applyUrlQueryParams(): void {
  const params = new URLSearchParams(window.location.search);
  const presetParam = params.get('preset');
  if (presetParam && ENVIRONMENT_PRESETS.some((p) => p.id === presetParam)) {
    const preset = getPresetById(presetParam);
    activePresetId = preset.id;
    activeConfig = { ...preset.config };
  }
  const seedParam = Number(params.get('seed'));
  if (Number.isInteger(seedParam) && seedParam >= 1 && seedParam <= 999999) {
    demand.seed = seedParam;
  }
  const speedParam = Number(params.get('speed'));
  if ([1, 2, 4, 8].includes(speedParam)) {
    speedMultiplier = speedParam;
    selSpeed.value = String(speedParam);
  }
  const tabParam = params.get('tab');
  if (tabParam === 'sim' || tabParam === 'optimizer' || tabParam === 'spec') {
    switchTab(tabParam);
  }
}

// Boot
initHelpTooltips();
applyUrlQueryParams();
renderPresetButtons();
syncControlsFromConfig();
restartSimulations();
requestAnimationFrame(tickLoop);

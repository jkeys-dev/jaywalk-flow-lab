import type { CandidateEvaluation, OptimizationProgress } from '../sim/types';

/**
 * Renders an interactive Pareto Frontier scatter plot (Mean Vehicle Velocity vs. Safety Score)
 * as clean responsive SVG inside `container`. Clicking any candidate invokes `onSelect`.
 */
export function renderParetoChart(
  container: HTMLElement,
  progress: OptimizationProgress,
  onSelect: (candidate: CandidateEvaluation) => void
): void {
  const w = 520;
  const h = 300;
  const padL = 54;
  const padR = 22;
  const padT = 22;
  const padB = 42;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const all = progress.allCandidates;
  if (all.length === 0) {
    container.innerHTML = '<div class="empty-chart">Run optimizer to populate Pareto frontier.</div>';
    return;
  }

  const vels = all.map((c) => c.metrics.meanVehicleSpeed);
  const safs = all.map((c) => c.metrics.safetyScore);
  const minV = Math.max(0, Math.floor(Math.min(...vels) - 0.5));
  const maxV = Math.ceil(Math.max(...vels) + 0.6);
  const minS = Math.max(0, Math.floor(Math.min(...safs, 60) / 10) * 10);
  const maxS = 102;

  const xOf = (v: number) => padL + ((v - minV) / Math.max(0.5, maxV - minV)) * plotW;
  const yOf = (s: number) => padT + (1 - (s - minS) / Math.max(1, maxS - minS)) * plotH;

  const frontierPts = progress.paretoFrontier
    .map((c) => `${xOf(c.metrics.meanVehicleSpeed).toFixed(1)},${yOf(c.metrics.safetyScore).toFixed(1)}`)
    .join(' ');

  // Build SVG gridlines
  const xTicks: number[] = [];
  for (let i = 0; i <= 4; i++) xTicks.push(minV + ((maxV - minV) * i) / 4);
  const yTicks: number[] = [];
  for (let i = 0; i <= 4; i++) yTicks.push(minS + ((100 - minS) * i) / 4);

  const gridLines = [
    ...xTicks.map(
      (v) => `
      <line x1="${xOf(v).toFixed(1)}" y1="${padT}" x2="${xOf(v).toFixed(1)}" y2="${h - padB}" stroke="rgba(148,163,184,0.12)" />
      <text x="${xOf(v).toFixed(1)}" y="${h - padB + 16}" fill="#94a3b8" font-size="10" text-anchor="middle">${v.toFixed(1)}</text>`
    ),
    ...yTicks.map(
      (s) => `
      <line x1="${padL}" y1="${yOf(s).toFixed(1)}" x2="${w - padR}" y2="${yOf(s).toFixed(1)}" stroke="rgba(148,163,184,0.12)" />
      <text x="${padL - 8}" y="${(yOf(s) + 3.5).toFixed(1)}" fill="#94a3b8" font-size="10" text-anchor="end">${s.toFixed(0)}</text>`
    ),
  ].join('');

  const pointsSvg = all
    .map((c) => {
      const cx = xOf(c.metrics.meanVehicleSpeed);
      const cy = yOf(c.metrics.safetyScore);
      const isBest = c.id === progress.bestCandidate.id;
      const isBase = c.id === progress.baselineCandidate.id;
      const isRaw = c.label === 'Raw Jaywalk';

      let fill = 'rgba(148, 163, 184, 0.45)';
      let stroke = 'rgba(148, 163, 184, 0.7)';
      let r = 4;

      if (c.isParetoOptimal) {
        fill = '#10b981';
        stroke = '#a7f3d0';
        r = 5.5;
      }
      if (isRaw) {
        fill = '#f43f5e';
        stroke = '#fecdd3';
        r = 6;
      }
      if (isBase) {
        fill = '#f59e0b';
        stroke = '#fef3c7';
        r = 6.5;
      }
      if (isBest) {
        fill = '#38bdf8';
        stroke = '#ffffff';
        r = 8;
      }

      const labelText = isBest
        ? 'Optimal Winner'
        : isBase
          ? 'Baseline 4-Way'
          : isRaw
            ? 'Raw Jaywalk'
            : '';

      const labelSvg = labelText
        ? `<text x="${(cx + (cx > w - 110 ? -10 : 10)).toFixed(1)}" y="${(cy - 8).toFixed(1)}" fill="${fill}" font-size="10.5" font-weight="600" text-anchor="${cx > w - 110 ? 'end' : 'start'}">${labelText}</text>`
        : '';

      return `
        <g class="pareto-dot" data-cid="${c.id}" style="cursor:pointer">
          <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="1.5">
            <title>${c.label ?? `Gen ${c.generation} #${c.id}`} | Score ${c.objectiveScore.toFixed(1)} | Vel ${c.metrics.meanVehicleSpeed.toFixed(2)} m/s | Safety ${c.metrics.safetyScore.toFixed(1)}</title>
          </circle>
          ${labelSvg}
        </g>`;
    })
    .join('');

  container.innerHTML = `
    <svg viewBox="0 0 ${w} ${h}" class="chart-svg" role="img" aria-label="Pareto frontier of vehicle velocity versus safety score">
      ${gridLines}
      <polyline points="${frontierPts}" fill="none" stroke="#10b981" stroke-width="2" stroke-dasharray="4 3" opacity="0.85" />
      ${pointsSvg}
      <text x="${padL + plotW / 2}" y="${h - 6}" fill="#cbd5e1" font-size="11" text-anchor="middle" font-weight="600">Mean Vehicle Velocity (m/s) →</text>
      <text x="14" y="${padT + plotH / 2}" fill="#cbd5e1" font-size="11" text-anchor="middle" font-weight="600" transform="rotate(-90 14 ${padT + plotH / 2})">Surrogate Safety Score →</text>
    </svg>
  `;

  container.querySelectorAll<SVGGElement>('.pareto-dot').forEach((node) => {
    node.addEventListener('click', () => {
      const cid = Number(node.dataset.cid);
      const found = all.find((x) => x.id === cid);
      if (found) onSelect(found);
    });
  });
}

/**
 * Renders the evolutionary convergence curve (Best Objective Score & Mean Population Score by generation).
 */
export function renderConvergenceChart(
  container: HTMLElement,
  progress: OptimizationProgress
): void {
  const hist = progress.generationHistory;
  if (hist.length === 0) {
    container.innerHTML = '<div class="empty-chart">No generations evaluated yet.</div>';
    return;
  }

  const w = 520;
  const h = 220;
  const padL = 50;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const scores = hist.flatMap((g) => [g.bestScore, g.meanScore]);
  const minY = Math.floor(Math.min(...scores, progress.baselineCandidate.objectiveScore) - 3);
  const maxY = Math.ceil(Math.max(...scores) + 3);
  const maxGen = Math.max(1, progress.totalGenerations);

  const xOf = (gen: number) => padL + (gen / maxGen) * plotW;
  const yOf = (val: number) => padT + (1 - (val - minY) / Math.max(1, maxY - minY)) * plotH;

  const bestPts = hist
    .map((g) => `${xOf(g.generation).toFixed(1)},${yOf(g.bestScore).toFixed(1)}`)
    .join(' ');
  const meanPts = hist
    .map((g) => `${xOf(g.generation).toFixed(1)},${yOf(g.meanScore).toFixed(1)}`)
    .join(' ');
  const baseY = yOf(progress.baselineCandidate.objectiveScore);

  const yTicks = [0, 0.33, 0.66, 1].map((t) => minY + (maxY - minY) * t);

  container.innerHTML = `
    <svg viewBox="0 0 ${w} ${h}" class="chart-svg" role="img" aria-label="Optimizer fitness convergence across generations">
      ${yTicks
        .map(
          (v) => `
          <line x1="${padL}" y1="${yOf(v).toFixed(1)}" x2="${w - padR}" y2="${yOf(v).toFixed(1)}" stroke="rgba(148,163,184,0.12)" />
          <text x="${padL - 8}" y="${(yOf(v) + 3.5).toFixed(1)}" fill="#94a3b8" font-size="10" text-anchor="end">${v.toFixed(0)}</text>`
        )
        .join('')}
      <line x1="${padL}" y1="${baseY.toFixed(1)}" x2="${w - padR}" y2="${baseY.toFixed(1)}" stroke="#f59e0b" stroke-width="1.4" stroke-dasharray="5 4" />
      <text x="${w - padR - 4}" y="${(baseY - 5).toFixed(1)}" fill="#f59e0b" font-size="9.5" text-anchor="end">Baseline (${progress.baselineCandidate.objectiveScore.toFixed(1)})</text>
      <polyline points="${meanPts}" fill="none" stroke="#64748b" stroke-width="1.8" />
      <polyline points="${bestPts}" fill="none" stroke="#38bdf8" stroke-width="2.6" />
      ${hist
        .map(
          (g) => `
          <circle cx="${xOf(g.generation).toFixed(1)}" cy="${yOf(g.bestScore).toFixed(1)}" r="3.5" fill="#38bdf8" />
          <text x="${xOf(g.generation).toFixed(1)}" y="${h - padB + 14}" fill="#94a3b8" font-size="9.5" text-anchor="middle">G${g.generation}</text>`
        )
        .join('')}
      <text x="${padL + plotW / 2}" y="${h - 4}" fill="#cbd5e1" font-size="10.5" text-anchor="middle" font-weight="600">Evolutionary Generation</text>
    </svg>
  `;
}

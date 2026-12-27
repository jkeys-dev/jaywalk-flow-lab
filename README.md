# Jaywalk Flow Lab

Live site: **[jaywalking.jkeys.dev](https://jaywalking.jkeys.dev)** (alias: [traffic-sim.jkeys.dev](https://traffic-sim.jkeys.dev))

A reproducible, pure-TypeScript microscopic traffic and pedestrian flow simulation + evolutionary streetscape optimizer deployed on Cloudflare Workers.

> **Disclaimer**: Generated with Gemini Neon and not yet fully vetted for correctness. Intended by the author as a starting point toward more robust traffic engineering and simulation, not as a final product or civil-engineering design tool.

## Core Research Question

A pedestrian crossing in front of a vehicle stopped at a 4-way stop stalls the intersection bottleneck server by 4–8 extra seconds, whereas crossing safely **behind** the stopped vehicle imposes zero extra delay beyond the standard stopping period. This lab explores how **physical streetscape modifications** can support safe rear-of-vehicle crossing ("safe jaywalking") and related geometry tricks to simultaneously raise traffic flow velocity and maintain high pedestrian safety.

## How the Simulation Works (High-Level Overview)

1. **Compile Street Geometry**: A 9-parameter `EnvironmentConfig` (crosswalk setback, stop-bar advance, curb bulb-outs, center refuge island, SFM barrier walls, jaywalk porosity, rear-of-car guidance, speed calming, and intersection control) is compiled into a deterministic 2D metric map (`±62m` four-way intersection).
2. **Spawn Matched Traffic (Common Random Numbers)**: Independent seeded Poisson streams spawn vehicles and pedestrians at bit-for-bit identical timestamps across any two environments, isolating geometry effects from random arrival noise.
3. **Synchronous 20 Hz Physics Tick (`dt = 0.05s`)**:
   - **Compute phase (read-only)**: Each vehicle computes its most restrictive IDM acceleration across free road, leading car, stop/yield/signal control, and visible pedestrians *ahead* of its front bumper (pedestrians *behind* the car impose zero delay). Each pedestrian evaluates TTC lane gaps, optionally shifts behind a stopped car, and computes its SFM net force (destination drive + ped repulsion + barrier walls + vehicle avoidance).
   - **Apply phase (simultaneous write)**: All positions and velocities update together via trapezoidal/Euler steps so agent iteration order never biases physics.
4. **Measure Flow & Surrogate Safety**: Every tick records vehicle velocity, pedestrian-caused car delay, pedestrian wait time, rear-of-car safe passes, TTC near-misses, emergency braking, and collisions, rolling them into a composite fitness score.
5. **Evolve Optimal Streetscapes**: The evolutionary optimizer evaluates candidate streetscapes across multiple CRN seeds in a Web Worker, combining elitism, crossover, and annealed mutation to trace the **Pareto frontier** of traffic speed vs. safety.

## Off-the-Shelf Algorithms (Maximally Reproducible)

1. **Vehicles — Intelligent Driver Model (IDM)**  
   Treiber, Hennecke & Helbing (2000), *Physical Review E* 62(2). Fixed 20 Hz (`dt = 0.05s`) synchronous double-buffered integration with textbook comfortable speed-zone adaptation and forward pedestrian yield corridor.
2. **Pedestrians — Social Force Model (SFM) + TTC Gap Acceptance**  
   Helbing & Molnár (1995), *Phys. Rev. E* 51(5); Helbing, Farkas & Vicsek (2000), *Nature* 407; Brewer et al. (2006) gap acceptance. Physical corner guardrails and planters are modeled as real SFM obstacle walls; raised center refuge islands enable 2-stage single-lane crossing.
3. **Surrogate Safety Measures (SSM)**  
   Tracks Time-To-Collision (`TTC < 1.5s` near-miss, `< 0.65s` severe conflict), conflict-induced emergency braking (`a < -4.5 m/s²`), and curb-parked sightline occlusion.
4. **Optimization — Common Random Numbers (CRN) Evolutionary Search**  
   Deterministic Mulberry32 PRNG with independent vehicle-spawn, pedestrian-spawn, and behavior streams so candidate environments face bit-for-bit identical arrivals.

## Local Development & Verification

```bash
npm ci
npm test                 # Vitest suite (determinism, IDM, single-car insight, multi-agent, optimizer, 300s anti-deadlock)
npm run bench            # Headless reproducible CLI benchmark across all 6 presets + optimizer
npm run dev              # Local Vite UI dev server
npm run dev:worker       # Local Cloudflare Worker + API preview
```

## Deploying to Cloudflare Workers

- **Forkers / standalone deploys**: Run `npm run build && npx wrangler deploy` (uses the top-level `workers_dev: true`, `routes: []` config so it deploys cleanly to your own `*.workers.dev` URL).
- **Cloudflare Workers Builds (Production CI/CD)**: Connect this repository in the Cloudflare Dashboard under **Workers & Pages → `traffic-flow-sim` → Settings → Builds**:
  - Build command: `npm ci && npm test && npm run build`
  - Deploy command: `npx wrangler deploy -e production`
  - Non-production branch deploy command: `npx wrangler versions upload`

## Reproducible Edge API

The Worker runs the exact same TypeScript simulation engine at:
- `GET /api/health`
- `GET /api/presets`
- `POST /api/benchmark` — accepts `{ config, demand, weights }` JSON and returns deterministic metrics and composite fitness score.

## License

[MIT](./LICENSE) © 2026 Jeremy Keys

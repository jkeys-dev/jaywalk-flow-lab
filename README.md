# Jaywalk Flow Lab

[![Live Interactive Lab](https://img.shields.io/badge/Live_Lab-jaywalking.jkeys.dev-0ea5e9?style=for-the-badge)](https://jaywalking.jkeys.dev)
[![CI](https://github.com/jkeys-dev/jaywalk-flow-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/jkeys-dev/jaywalk-flow-lab/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](./LICENSE)

A reproducible, pure-TypeScript microscopic traffic & pedestrian flow simulation and evolutionary streetscape optimizer deployed on Cloudflare Workers.

[![Jaywalk Flow Lab A/B Simulation Demo — click to launch live](docs/demo.gif)](https://jaywalking.jkeys.dev)

*Left: Standard 4-Way Stop Baseline · Right: Engineered Safe-Jaywalk 4-Way (set-back crossings, curb bulb-outs, raised 2-stage refuge islands, corner SFM barriers) running simultaneously on identical seeded arrivals (`seed=42`, `4×` playback).*

> **Disclaimer**: Generated with Gemini Neon and not yet fully vetted for correctness. Intended by the author as a starting point toward more robust traffic engineering and simulation, not as a final product or civil-engineering design tool.

---

## Try Live Scenarios (1-Click Deep Links)

GitHub READMEs strip executable JavaScript, so each link below opens the live simulator pre-loaded to that exact scenario against the Standard 4-Way Stop Baseline on identical seeded arrivals:

| Scenario | What to Watch | Launch |
| --- | --- | --- |
| **Safe-Jaywalk (4-Way)** | Set-back crossings + bulb-outs + refuge islands cut ped-caused car delay **-71%** & near-misses **5×** | [Open A/B Sim →](https://jaywalking.jkeys.dev/?preset=safe-jaywalk-engineered&speed=2) |
| **Raw Unmodified Jaywalking** | Higher speed than baseline, but parked-car occlusion drives **2.4×** more near-misses | [Open A/B Sim →](https://jaywalking.jkeys.dev/?preset=unmodified-jaywalk&speed=2) |
| **Set-Back Crossing Only** | Single highest-value standalone tweak — shifts crossings behind Car #1's rear bumper | [Open A/B Sim →](https://jaywalking.jkeys.dev/?preset=setback-behind-car&speed=2) |
| **Mini-Roundabout + Set-Back** | Continuous flow + set-back refuge lifts velocity **+78%** with **0.0** near-misses | [Open A/B Sim →](https://jaywalking.jkeys.dev/?preset=roundabout-safe-jaywalk&speed=2) |
| **Evolutionary Auto-Optimizer** | Evolve streetscape parameters in a background Web Worker & explore the Pareto frontier | [Open Optimizer →](https://jaywalking.jkeys.dev/?tab=optimizer) |
| **Model Spec & Preset Matrix** | Inspect equations, run all 6 presets headlessly, or export reproducible JSON | [Open Spec →](https://jaywalking.jkeys.dev/?tab=spec) |

---

## Core Research Question

A pedestrian crossing **in front** of a vehicle stopped at a 4-way stop stalls the intersection bottleneck server by 4–8 extra seconds, whereas crossing safely **behind** the stopped vehicle imposes zero extra delay beyond the standard stopping period. This lab explores how **physical streetscape modifications** can support safe rear-of-vehicle crossing ("safe jaywalking") and related geometry tricks to simultaneously raise traffic flow velocity and maintain high pedestrian safety.

## How the Simulation Works

```mermaid
flowchart LR
    A["9-Param EnvironmentConfig<br/>(setback, bulb-outs, refuge, walls...)"] --> B["2D Metric Geometry<br/>(lanes, stop bars, sightlines)"]
    S["Seeded Mulberry32 PRNG<br/>(Common Random Numbers)"] --> C["20 Hz Double-Buffered Tick<br/>(IDM Cars + SFM Pedestrians)"]
    B --> C
    C --> D["Flow & Surrogate Safety<br/>(Vel, Delay, TTC, Hard Brakes)"]
    D --> E["Evolutionary Optimizer<br/>(Pareto Frontier: Speed vs. Safety)"]
    E -.->|Next generation| A
```

1. **Compile Street Geometry**: A 9-parameter `EnvironmentConfig` compiles into a deterministic 2D metric map (`±62 m` four-way intersection) with lanes, stop bars, setback crosswalks, curb bulb-outs, raised refuge islands, driver sightlines, and physical SFM wall segments.
2. **Spawn Matched Traffic (CRN)**: Independent seeded Poisson streams spawn vehicles and pedestrians at bit-for-bit identical timestamps across any two environments, isolating geometry effects from arrival noise.
3. **Synchronous 20 Hz Physics Tick (`dt = 0.05s`)**:
   - **Compute phase (read-only)**: Each car computes its most restrictive IDM acceleration across free road, leading car, intersection control, and visible pedestrians *ahead* of its front bumper (pedestrians crossing *behind* impose zero delay). Each pedestrian runs TTC gap acceptance, optionally targets the wake behind a stopped car, and computes SFM forces.
   - **Apply phase (simultaneous write)**: All kinematics update together so agent order never biases physics.
4. **Score Flow & Surrogate Safety**: Tracks mean vehicle velocity, pedestrian-caused car delay, pedestrian wait time, rear-of-car safe passes, TTC near-misses (`< 1.5s` / `< 0.65s`), and conflict-induced hard braking (`< -4.5 m/s²`).
5. **Evolve Optimal Streetscapes**: The Auto-Optimizer runs multi-seed CRN evolutionary search in a Web Worker to trace the **Pareto frontier** of traffic speed vs. safety.

---

## 5-Seed CRN Ablation Snapshot

<details open>
<summary><strong>Click to toggle 5-seed ablation table (180s per seed, 680 veh/hr, 520 ped/hr)</strong></summary>

| Configuration | Fitness | Mean Veh Vel | Ped-Caused Car Delay | Ped Delay | Safety | Near-Miss / 3m | Rear-Pass % |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Baseline 4-Way Stop** | 55.9 | 4.82 m/s | 1.26 s | 9.9 s | 85.9 | 1.0 | 16% |
| + Curb Bulb-Outs only (2.1m) | 59.3 | 5.03 m/s | 0.87 s | 8.1 s | 88.2 | 0.6 | 32% |
| + Refuge Island only (1.6m) | 55.7 | 5.11 m/s | 0.76 s | 9.4 s | 85.0 | 0.8 | 35% |
| + Set-Back Crossing only (6.5m) | 62.5 | 4.99 m/s | 0.90 s | 7.4 s | 89.3 | 0.6 | 56% |
| + Raw Jaywalk (no infra) | 57.8 | 5.02 m/s | 0.65 s | 4.4 s | 76.9 | 2.4 | 48% |
| **+ Full Safe-Jaywalk (4-Way)** | **65.2** | **5.11 m/s** | **0.37 s (-71%)** | **7.7 s (-22%)** | **94.8** | **0.2** | **68%** |
| + Fixed Signal + Refuge | 68.6 | 6.69 m/s | 0.25 s | 7.3 s | 91.5 | 0.6 | 74% |
| **+ Mini-Roundabout + Set-Back** | **78.9** | **8.56 m/s (+78%)** | **0.15 s (-88%)** | **4.6 s (-54%)** | **94.9** | **0.0** | **78%** |

</details>

<details>
<summary><strong>Peer-Reviewed Equations &amp; Published Constants (IDM + SFM)</strong></summary>

1. **Intelligent Driver Model (IDM)** — Treiber, Hennecke & Helbing (2000), *Phys. Rev. E* 62(2):
   ```text
   a_IDM(v, s, Δv) = a · [ 1 − (v / v₀)^δ − (s*(v, Δv) / s)² ]
   s*(v, Δv)       = s₀ + max(0, v·T + (v·Δv) / (2·√(a·b)))
   ```
   `v₀ = 13.4 m/s` (~30 mph base), `T = 1.5 s`, `s₀ = 2.0 m`, `a = 1.45 m/s²`, `b = 2.1 m/s²`, `b_max = 8.0 m/s²`, `δ = 4`.

2. **Social Force Model (SFM) + TTC Gap Acceptance** — Helbing & Molnár (1995), *Phys. Rev. E* 51(5); Helbing, Farkas & Vicsek (2000), *Nature* 407; Brewer et al. (2006):
   ```text
   m_i · dv_i/dt = m_i · (v_i⁰ e_i⁰ − v_i)/τ_i + Σ f_ij^ped + Σ f_iW^wall + Σ f_ic^veh
   f_repulsion   = [ A · exp((r_sum − d) / B) + k · max(0, r_sum − d) ] · n
   ```
   `v⁰ ~ N(1.34, 0.18) m/s` (Weidmann 1993), `τ = 0.5 s`, `m = 75 kg`, `r = 0.30 m`.

</details>

<details>
<summary><strong>Reproduce via Local CLI or Live Cloudflare Worker Edge API</strong></summary>

```bash
# Local reproducible tests & CLI benchmark
npm ci
npm test
npm run bench
npm run dev
```

Or run an exact headless episode on Cloudflare's edge (identical TypeScript engine):
```bash
curl -s -X POST https://traffic-flow-sim.jkeys-dev.workers.dev/api/benchmark \
  -H "Content-Type: application/json" \
  -d '{"config":{"crosswalkOffsetMeters":6.5,"stopLineAdvanceMeters":5,"curbExtensionMeters":2.1,"refugeIslandWidthMeters":1.5,"jaywalkChanneling":"corner-barriers","jaywalkPermissiveness":0.65,"behindCarAwareness":0.92,"speedCalmingFactor":0.98,"intersectionControl":"four-way-stop"},"demand":{"vehicleRatePerHour":680,"pedestrianRatePerHour":520,"seed":42,"durationSeconds":120}}'
```

</details>

---

## Deploying to Cloudflare Workers

- **Forkers / standalone deploys**: `npm run build && npx wrangler deploy` (deploys to your own `*.workers.dev` URL; top-level `routes: []`).
- **Cloudflare Workers Builds (Production CI/CD)**: Connect this repository in **Workers & Pages → `traffic-flow-sim` → Settings → Builds**:
  - Build command: `npm ci && npm test && npm run build`
  - Deploy command: `npx wrangler deploy -e production`
  - Non-production branch deploy command: `npx wrangler versions upload`

## License

[MIT](./LICENSE) © 2026 Jeremy Keys

import { describe, expect, it } from 'vitest';
import worker from '../../worker';

const mockEnv = {
  ASSETS: {
    fetch: async () => new Response('static-asset', { status: 200 }),
  },
};

describe('Cloudflare Worker API', () => {
  it('serves health and presets endpoints', async () => {
    const healthRes = await worker.fetch(new Request('https://jaywalking.jkeys.dev/api/health'), mockEnv);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean };
    expect(health.ok).toBe(true);

    const presetsRes = await worker.fetch(new Request('https://jaywalking.jkeys.dev/api/presets'), mockEnv);
    expect(presetsRes.status).toBe(200);
    const presets = (await presetsRes.json()) as { presets: unknown[] };
    expect(presets.presets.length).toBeGreaterThanOrEqual(6);
  });

  it('clamps out-of-range inputs and runs deterministic headless benchmark', async () => {
    const req = new Request('https://jaywalking.jkeys.dev/api/benchmark', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config: { crosswalkOffsetMeters: 999, jaywalkChanneling: 'invalid-value' },
        demand: { durationSeconds: 9999, seed: 42 },
      }),
    });
    const res = await worker.fetch(req, mockEnv);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      config: { crosswalkOffsetMeters: number; jaywalkChanneling: string };
      demand: { durationSeconds: number };
      objectiveScore: number;
    };
    expect(data.config.crosswalkOffsetMeters).toBe(18);
    expect(data.config.jaywalkChanneling).toBe('none');
    expect(data.demand.durationSeconds).toBe(180);
    expect(Number.isFinite(data.objectiveScore)).toBe(true);
  });

  it('falls through non-API routes to ASSETS', async () => {
    const res = await worker.fetch(new Request('https://jaywalking.jkeys.dev/'), mockEnv);
    expect(await res.text()).toBe('static-asset');
  });
});

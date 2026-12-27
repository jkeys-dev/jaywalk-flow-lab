/**
 * Deterministic 32-bit PRNG (Mulberry32) for 100% bit-for-bit reproducible
 * simulation episodes and Common Random Numbers (CRN) optimization.
 */
export class SeededRNG {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
    if (this.state === 0) this.state = 0x6d2b79f5;
  }

  /** Uniform float in [0, 1) */
  next(): number {
    // Mulberry32 Weyl step + bit-avalanche mix; divides by 2^32 for [0, 1)
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Uniform float in [min, max) */
  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** Uniform integer in [min, max] inclusive */
  int(min: number, max: number): number {
    return Math.floor(this.range(min, max + 1));
  }

  /** Box-Muller standard normal sample with given mean and stdDev */
  normal(mean = 0, stdDev = 1): number {
    const u1 = Math.max(1e-12, this.next());
    const u2 = this.next();
    // Box-Muller transform: turns two uniform [0,1) draws into a Gaussian N(0,1)
    const z0 = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
    return mean + z0 * stdDev;
  }

  /** Exponential inter-arrival time for Poisson process with rate lambda (events/sec) */
  exponential(ratePerSec: number): number {
    if (ratePerSec <= 0) return Infinity;
    const u = Math.max(1e-12, this.next());
    // Inverse-CDF of Exp(lambda): memoryless gap between random Poisson arrivals
    return -Math.log(u) / ratePerSec;
  }

  /** Pick uniformly from non-empty array */
  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)]!;
  }
}

import { runEnvironmentOptimizer } from '../sim/optimizer';
import type { OptimizationOptions, OptimizationProgress } from '../sim/types';

export interface OptimizerWorkerRequest {
  type: 'start';
  options: OptimizationOptions;
}

export interface OptimizerWorkerResponse {
  type: 'progress' | 'done' | 'error';
  progress?: OptimizationProgress;
  error?: string;
}

self.onmessage = (event: MessageEvent<OptimizerWorkerRequest>) => {
  if (event.data.type !== 'start') return;

  try {
    const finalProgress = runEnvironmentOptimizer(event.data.options, (progress) => {
      const msg: OptimizerWorkerResponse = { type: 'progress', progress };
      self.postMessage(msg);
    });

    const doneMsg: OptimizerWorkerResponse = { type: 'done', progress: finalProgress };
    self.postMessage(doneMsg);
  } catch (err) {
    const errMsg: OptimizerWorkerResponse = {
      type: 'error',
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(errMsg);
  }
};

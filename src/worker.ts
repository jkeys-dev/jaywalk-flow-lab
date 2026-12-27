import { handleBenchmark, handleHealth, handlePresets } from './worker/handlers';
import { preflightResponse } from './worker/http';

export interface Env {
  ASSETS: {
    fetch(request: Request | string | URL): Promise<Response>;
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (request.method === 'OPTIONS' && pathname.startsWith('/api/')) {
      return preflightResponse();
    }
    if (pathname === '/api/health') {
      return handleHealth();
    }
    if (pathname === '/api/presets' && request.method === 'GET') {
      return handlePresets();
    }
    if (pathname === '/api/benchmark' && request.method === 'POST') {
      return handleBenchmark(request);
    }

    return env.ASSETS.fetch(request);
  },
};

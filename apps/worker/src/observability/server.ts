import http from 'node:http';
import type { Registry } from 'prom-client';

export interface ObservabilityServerOptions {
  readonly port: number;
  readonly host: string;
  readonly registry: Registry;
  readonly ready: () => Promise<Record<string, 'up' | 'down'>>;
}

/** Minimal internal HTTP server: liveness, readiness and Prometheus metrics. Never publish it. */
export function startObservabilityServer(options: ObservabilityServerOptions): http.Server {
  const server = http.createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    const send = (status: number, contentType: string, body: string) => {
      res.writeHead(status, { 'content-type': contentType, 'cache-control': 'no-store' });
      res.end(body);
    };
    const json = (status: number, body: unknown) => send(status, 'application/json', JSON.stringify(body));

    if (req.method !== 'GET') {
      json(405, { status: 'method_not_allowed' });
      return;
    }
    if (path === '/health/live') {
      json(200, { status: 'ok', service: 'gifty-worker', timestamp: new Date().toISOString() });
      return;
    }
    if (path === '/health/ready') {
      options
        .ready()
        .then((checks) => {
          const healthy = Object.values(checks).every((value) => value === 'up');
          json(healthy ? 200 : 503, { status: healthy ? 'ready' : 'degraded', checks });
        })
        .catch(() => json(503, { status: 'degraded' }));
      return;
    }
    if (path === '/metrics') {
      options.registry
        .metrics()
        .then((body) => send(200, options.registry.contentType, body))
        .catch(() => json(500, { status: 'metrics_unavailable' }));
      return;
    }
    json(404, { status: 'not_found' });
  });
  server.listen(options.port, options.host);
  return server;
}

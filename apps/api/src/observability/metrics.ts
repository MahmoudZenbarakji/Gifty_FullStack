import { Registry, collectDefaultMetrics, Counter, Histogram } from 'prom-client';

export interface ApiMetrics {
  readonly registry: Registry;
  observe(method: string, route: string | undefined, status: number, seconds: number): void;
}

/** Prometheus registry for the API. Route labels use the matched template, never the raw URL. */
export function createApiMetrics(): ApiMetrics {
  const registry = new Registry();
  registry.setDefaultLabels({ service: 'gifty-api' });
  collectDefaultMetrics({ register: registry });

  const requests = new Counter({
    name: 'gifty_http_requests_total',
    help: 'HTTP requests handled by the API',
    labelNames: ['method', 'route', 'status'] as const,
    registers: [registry],
  });
  const duration = new Histogram({
    name: 'gifty_http_request_duration_seconds',
    help: 'HTTP request latency in seconds',
    labelNames: ['method', 'route', 'status_class'] as const,
    buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  });

  return {
    registry,
    observe(method, route, status, seconds) {
      const label = route ?? 'unmatched';
      requests.inc({ method, route: label, status: String(status) });
      duration.observe({ method, route: label, status_class: `${Math.floor(status / 100)}xx` }, seconds);
    },
  };
}

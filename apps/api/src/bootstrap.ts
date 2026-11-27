import 'reflect-metadata';
import crypto from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import type { AppConfig } from './config/app-config';
import { createApiLogger } from './config/logger';
import { createApiMetrics } from './observability/metrics';
import { PinoNestLogger } from './observability/nest-logger';

/** Builds the fully configured Nest application (shared by `main.ts` and the e2e tests). */
export async function createApp(
  config: AppConfig,
  options: { quietLogs?: boolean } = {},
): Promise<NestFastifyApplication> {
  const adapter = new FastifyAdapter({
    logger: false,
    trustProxy: true,
    bodyLimit: 64 * 1024,
  });

  const logger = createApiLogger(options.quietLogs ? 'silent' : config.env.LOG_LEVEL);
  const metrics = createApiMetrics();
  const fastify = adapter.getInstance();
  const hardenedHeaders = config.env.APP_ENV !== 'local';
  const quietPaths = new Set(['/health/live', '/health/ready', '/metrics']);

  fastify.addHook('onRequest', async (request, reply) => {
    const incoming = request.headers['x-correlation-id'];
    const correlationId =
      typeof incoming === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(incoming.trim())
        ? incoming.trim()
        : crypto.randomUUID();
    (request as unknown as { correlationId?: string }).correlationId = correlationId;
    reply.header('x-correlation-id', correlationId);
  });

  fastify.addHook('onSend', async (_request, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    if (!reply.hasHeader('cache-control')) {
      reply.header('cache-control', 'no-store');
    }
    if (hardenedHeaders) {
      reply.header('x-frame-options', 'DENY');
      reply.header('referrer-policy', 'no-referrer');
      reply.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
      reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
    }
    return payload;
  });

  fastify.addHook('onResponse', async (request, reply) => {
    const route = request.routeOptions?.url;
    const seconds = reply.elapsedTime / 1000;
    metrics.observe(request.method, route, reply.statusCode, seconds);
    const actor = (request as unknown as { actor?: { actorId: string; realm: string } }).actor;
    const level = quietPaths.has(route ?? '') && reply.statusCode < 400 ? 'debug' : 'info';
    logger[level](
      {
        correlationId: (request as unknown as { correlationId?: string }).correlationId,
        method: request.method,
        route: route ?? 'unmatched',
        status: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime),
        realm: actor?.realm,
        actorId: actor?.actorId,
        ip: request.ip,
      },
      'request completed',
    );
  });

  fastify.get('/metrics', async (_request, reply) => {
    reply.header('content-type', metrics.registry.contentType);
    return metrics.registry.metrics();
  });

  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, {
    bufferLogs: true,
    rawBody: true,
    ...(options.quietLogs ? { logger: ['error' as const] } : {}),
  });

  if (!options.quietLogs) {
    app.useLogger(new PinoNestLogger(logger));
  }

  app.enableCors({
    origin: config.corsOrigins as string[],
    credentials: true,
  });
  app.enableShutdownHooks();

  if (config.env.ENABLE_SWAGGER && config.env.APP_ENV !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('GIFTY Platform API')
      .setDescription(
        'Project GIFTY Phase 2: customer purchase and partner cash path (Syria pilot; online payments stubbed)',
      )
      .setVersion('0.2.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, swaggerConfig));
  }

  return app;
}

import 'reflect-metadata';
import crypto from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import type { AppConfig } from './config/app-config';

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

  adapter.getInstance().addHook('onRequest', async (request, reply) => {
    const incoming = request.headers['x-correlation-id'];
    const correlationId =
      typeof incoming === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(incoming.trim())
        ? incoming.trim()
        : crypto.randomUUID();
    (request as unknown as { correlationId?: string }).correlationId = correlationId;
    reply.header('x-correlation-id', correlationId);
  });

  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, {
    bufferLogs: true,
    rawBody: true,
    ...(options.quietLogs ? { logger: ['error' as const] } : {}),
  });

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

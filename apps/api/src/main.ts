import 'reflect-metadata';
import crypto from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { loadAppConfig } from './config/app-config';
import { createApiLogger } from './config/logger';

async function bootstrap(): Promise<void> {
  const config = loadAppConfig();
  const logger = createApiLogger(config.env.LOG_LEVEL);

  const adapter = new FastifyAdapter({
    logger: false,
    trustProxy: true,
  });

  const fastifyInstance = adapter.getInstance();
  fastifyInstance.addHook('onRequest', async (request, reply) => {
    const incoming = request.headers['x-correlation-id'];
    const correlationId =
      typeof incoming === 'string' && incoming.trim().length > 0
        ? incoming.trim()
        : crypto.randomUUID();
    (request as unknown as { correlationId?: string }).correlationId = correlationId;
    reply.header('x-correlation-id', correlationId);
  });

  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, {
    bufferLogs: true,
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
        'Project GIFTY Phase 1 Foundation API — Syria pilot (partner cash real, online payments stubbed)',
      )
      .setVersion('0.1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('docs', app, document);
  }

  await app.listen(config.env.API_PORT, config.env.API_HOST);
  logger.info(
    {
      host: config.env.API_HOST,
      port: config.env.API_PORT,
      appEnv: config.env.APP_ENV,
      market: config.env.MARKET_COUNTRY_CODE,
      onlinePaymentsMode: config.env.ONLINE_PAYMENTS_MODE,
    },
    'GIFTY API listening',
  );
}

bootstrap().catch((error) => {
  console.error('Failed to bootstrap GIFTY API:', error);
  process.exit(1);
});

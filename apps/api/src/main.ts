import { createApp } from './bootstrap';
import { loadAppConfig } from './config/app-config';
import { createApiLogger } from './config/logger';

async function bootstrap(): Promise<void> {
  const config = loadAppConfig();
  const logger = createApiLogger(config.env.LOG_LEVEL);

  const app = await createApp(config);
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

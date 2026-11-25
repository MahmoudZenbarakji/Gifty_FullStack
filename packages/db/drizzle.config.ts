import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/schema/index.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgresql://gifty_migrator:local_dev_only@localhost:5432/gifty_local',
  },
  strict: true,
  verbose: true,
});

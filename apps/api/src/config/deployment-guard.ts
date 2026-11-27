import type { ApiEnv } from '@gifty/config';

export interface DeploymentGuardInput {
  readonly env: ApiEnv;
  readonly corsOrigins: readonly string[];
  readonly adminIpAllowlist: readonly string[];
  readonly secrets: Readonly<Record<string, string>>;
  readonly knownDevSecrets: readonly string[];
}

const FORBIDDEN_DB_USERS = new Set(['postgres', 'gifty_migrator']);
const OPEN_ALLOWLIST_ENTRIES = new Set(['*', '0.0.0.0/0', '::/0']);
const MIN_SECRET_LENGTH = 32;

/**
 * Fail-fast checks for every internet-facing environment (staging, testing, production).
 * Returns human-readable problems (never secret values); the caller throws one aggregated error so
 * a misconfigured server refuses to start instead of running with weak settings.
 */
export function findDeploymentProblems(input: DeploymentGuardInput): string[] {
  const { env, corsOrigins, adminIpAllowlist, secrets, knownDevSecrets } = input;
  if (env.APP_ENV === 'local') {
    return [];
  }

  const problems: string[] = [];

  for (const [name, value] of Object.entries(secrets)) {
    if (value.length < MIN_SECRET_LENGTH) {
      problems.push(`${name} must be at least ${MIN_SECRET_LENGTH} characters`);
    }
    if (knownDevSecrets.includes(value)) {
      problems.push(`${name} is set to a publicly known development value`);
    }
  }
  const seen = new Map<string, string>();
  for (const [name, value] of Object.entries(secrets)) {
    const previous = seen.get(value);
    if (previous) {
      problems.push(`${name} must differ from ${previous} (use a separate random value per secret)`);
    }
    seen.set(value, name);
  }

  if (corsOrigins.length === 0) {
    problems.push('CORS_ORIGINS must list the public https origins of the web apps');
  }
  for (const origin of corsOrigins) {
    if (origin === '*' || !/^https:\/\/[^/*\s]+$/.test(origin)) {
      problems.push(`CORS_ORIGINS entry "${origin}" must be an https origin without path or wildcard`);
    }
  }

  if (adminIpAllowlist.length === 0) {
    problems.push('ADMIN_IP_ALLOWLIST must not be empty');
  }
  for (const entry of adminIpAllowlist) {
    if (OPEN_ALLOWLIST_ENTRIES.has(entry)) {
      problems.push(`ADMIN_IP_ALLOWLIST must not contain "${entry}" (it disables the allowlist)`);
    }
  }

  if (env.AUTH_STUB_MODE) {
    problems.push('AUTH_STUB_MODE must be false');
  }
  if (env.APP_ENV === 'production') {
    if (env.OTP_EXPOSE_DEV_CODE) {
      problems.push('OTP_EXPOSE_DEV_CODE must be false in production');
    }
  }

  try {
    const url = new URL(env.DATABASE_URL);
    const user = decodeURIComponent(url.username);
    if (FORBIDDEN_DB_USERS.has(user)) {
      problems.push(
        `DATABASE_URL must use the least-privilege runtime role (gifty_app), not "${user}"; ` +
          'migrations run separately as the owner role',
      );
    }
    const password = decodeURIComponent(url.password);
    if (password.length < 16 || /local_dev_only|change_me/i.test(password)) {
      problems.push('DATABASE_URL password must be a strong random value (16+ characters)');
    }
  } catch {
    problems.push('DATABASE_URL is not a valid URL');
  }

  return problems;
}

export function assertDeploymentConfig(input: DeploymentGuardInput): void {
  const problems = findDeploymentProblems(input);
  if (problems.length > 0) {
    throw new Error(
      `Refusing to start with unsafe configuration (APP_ENV=${input.env.APP_ENV}):\n - ${problems.join('\n - ')}`,
    );
  }
}

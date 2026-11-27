import pino from 'pino';

export function createApiLogger(level = 'info') {
  return pino({
    level,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        '*.password',
        '*.passwordHash',
        '*.cardCode',
        '*.pin',
        '*.otp',
        '*.secret',
        '*.token',
      ],
      censor: '[REDACTED]',
    },
    base: {
      service: 'gifty-api',
    },
  });
}

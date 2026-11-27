import pino from 'pino';

export function createApiLogger(level = 'info') {
  return pino({
    level,
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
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
        'password',
        'cardCode',
        'otp',
        'pin',
        'secret',
        'token',
        'code',
        '*.code',
      ],
      censor: '[REDACTED]',
    },
    base: {
      service: 'gifty-api',
    },
  });
}

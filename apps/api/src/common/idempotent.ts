import { HttpException, HttpStatus } from '@nestjs/common';
import { IDEMPOTENCY_KEY_PATTERN } from '@gifty/contracts';
import type { IdempotentOutcome } from '@gifty/db';
import { ApiException, type ErrorBody } from './errors';

export function assertIdempotencyKey(key: string): string {
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw new ApiException(
      HttpStatus.BAD_REQUEST,
      'IDEMPOTENCY_KEY_REQUIRED',
      'Missing or invalid Idempotency-Key header (must be 8-128 URL-safe characters)',
    );
  }
  return key;
}

/** Converts a stored/executed idempotent outcome into the HTTP response (or error). */
export function unwrapIdempotent<T>(outcome: IdempotentOutcome<T | ErrorBody>): T {
  if (outcome.state === 'payload_mismatch') {
    throw new ApiException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'IDEMPOTENCY_KEY_REUSED',
      'This Idempotency-Key was already used with a different request payload',
    );
  }
  if (outcome.state === 'in_progress') {
    throw new ApiException(
      HttpStatus.CONFLICT,
      'REQUEST_IN_PROGRESS',
      'A request with this Idempotency-Key is still being processed',
    );
  }
  if (outcome.status >= 400) {
    throw new HttpException(outcome.body as ErrorBody, outcome.status);
  }
  return outcome.body as T;
}

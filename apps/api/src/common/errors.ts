import { HttpException, type HttpStatus } from '@nestjs/common';

/** HTTP error carrying a stable machine-readable `code` next to the human message. */
export class ApiException extends HttpException {
  constructor(status: HttpStatus | number, code: string, message: string) {
    super({ statusCode: status, error: code, code, message }, status);
  }
}

export interface ErrorBody {
  readonly statusCode: number;
  readonly code: string;
  readonly message: string;
}

export function errorBody(status: number, code: string, message: string): ErrorBody {
  return { statusCode: status, code, message };
}

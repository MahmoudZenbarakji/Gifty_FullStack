import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { ApiException } from './errors';
import { SCHEMA_OUT_OF_DATE_MESSAGE, isSchemaDriftError } from './schema-drift';

/**
 * Maps Postgres undefined_table / undefined_column (usually "forgot to migrate after pull")
 * to a stable 503 SCHEMA_OUT_OF_DATE instead of an opaque Nest 500.
 */
@Catch()
export class SchemaDriftExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(SchemaDriftExceptionFilter.name);

  constructor(private readonly httpAdapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.httpAdapterHost;
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      httpAdapter.reply(response, typeof body === 'string' ? { statusCode: status, message: body } : body, status);
      return;
    }

    if (isSchemaDriftError(exception)) {
      this.logger.warn(
        exception instanceof Error ? exception.message : 'schema drift',
        exception instanceof Error ? exception.stack : undefined,
      );
      const mapped = new ApiException(
        HttpStatus.SERVICE_UNAVAILABLE,
        'SCHEMA_OUT_OF_DATE',
        SCHEMA_OUT_OF_DATE_MESSAGE,
      );
      httpAdapter.reply(response, mapped.getResponse(), mapped.getStatus());
      return;
    }

    this.logger.error(
      exception instanceof Error ? exception.message : exception,
      exception instanceof Error ? exception.stack : undefined,
    );
    httpAdapter.reply(
      response,
      { statusCode: HttpStatus.INTERNAL_SERVER_ERROR, code: 'INTERNAL', message: 'Internal server error' },
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }
}

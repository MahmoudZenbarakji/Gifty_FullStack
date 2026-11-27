import type { FastifyReply } from 'fastify';

export interface CsvResult {
  filename: string;
  csv: string;
  truncated?: boolean;
}

/** Writes download headers and returns the body; use with `@Res({ passthrough: true })`. */
export function sendCsv(reply: FastifyReply, result: CsvResult): string {
  reply.header('content-type', 'text/csv; charset=utf-8');
  reply.header('content-disposition', `attachment; filename="${result.filename}"`);
  reply.header('cache-control', 'no-store');
  if (result.truncated) reply.header('x-report-truncated', 'true');
  return result.csv;
}

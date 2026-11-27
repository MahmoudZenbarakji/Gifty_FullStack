import { HttpStatus } from '@nestjs/common';
import type { ReportPeriodDto } from '@gifty/contracts';
import { resolveReportPeriod, type ReportPeriod } from '@gifty/domain';
import { ApiException } from '../common/errors';

const MESSAGES = {
  INVALID_DATE: 'from/to must be dates in YYYY-MM-DD form',
  INVALID_RANGE: 'The period end is before its start',
  RANGE_TOO_LONG: 'The period may span at most 366 days',
  RANGE_IN_FUTURE: 'The period starts in the future',
} as const;

export function parsePeriod(from: string | undefined, to: string | undefined): ReportPeriod {
  const result = resolveReportPeriod({ from: from || undefined, to: to || undefined });
  if (!result.ok) throw new ApiException(HttpStatus.BAD_REQUEST, result.code, MESSAGES[result.code]);
  return result.period;
}

export function toPeriodDto(period: ReportPeriod): ReportPeriodDto {
  return {
    fromDate: period.fromDate,
    toDate: period.toDate,
    start: period.start.toISOString(),
    end: period.end.toISOString(),
  };
}

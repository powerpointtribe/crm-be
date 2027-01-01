import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { ServiceReportSearchDto } from './service-report-search.dto';

describe('ServiceReportSearchDto includeInactive', () => {
  const read = (query: Record<string, unknown>) =>
    plainToInstance(ServiceReportSearchDto, query, { enableImplicitConversion: true })
      .includeInactive;

  it('reads the query text "false" as false, so deleted reports stay out of the list', () => {
    expect(read({ includeInactive: 'false' })).toBe(false);
    expect(read({})).toBeFalsy();
  });

  it('reads "true" as true', () => {
    expect(read({ includeInactive: 'true' })).toBe(true);
    expect(read({ includeInactive: true })).toBe(true);
  });
});

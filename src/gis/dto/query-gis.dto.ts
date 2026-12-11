import { IsOptional, IsDateString, IsMongoId } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class QueryGisDashboardDto {
  @ApiPropertyOptional({ description: 'Branch ID to filter by' })
  @IsOptional()
  @IsMongoId()
  branch?: string;

  @ApiPropertyOptional({ description: 'Start of date range (ISO string)' })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ description: 'End of date range (ISO string, defaults to now)' })
  @IsOptional()
  @IsDateString()
  endDate?: string;
}

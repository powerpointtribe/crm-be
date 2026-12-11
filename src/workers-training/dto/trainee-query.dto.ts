import {
  IsOptional,
  IsString,
  IsNumber,
  Min,
  Max,
  IsEnum,
  IsMongoId,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  WorkersTrainingStatus,
  TrainingOutcome,
} from '../../common/enums/workers-training.enum';

export class TraineeQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Type(() => Number)
  page?: number = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(100)
  @Type(() => Number)
  limit?: number = 25;

  @ApiPropertyOptional({ default: 'enrollmentDate' })
  @IsOptional()
  @IsString()
  sortBy?: string = 'enrollmentDate';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsString()
  sortOrder?: 'asc' | 'desc' = 'desc';

  @ApiPropertyOptional({ description: 'Search by member name or email' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Filter by cohort ID' })
  @IsOptional()
  @IsMongoId()
  cohort?: string;

  @ApiPropertyOptional({ enum: WorkersTrainingStatus })
  @IsOptional()
  @IsEnum(WorkersTrainingStatus)
  status?: WorkersTrainingStatus;

  @ApiPropertyOptional({ enum: TrainingOutcome })
  @IsOptional()
  @IsEnum(TrainingOutcome)
  outcome?: TrainingOutcome;
}

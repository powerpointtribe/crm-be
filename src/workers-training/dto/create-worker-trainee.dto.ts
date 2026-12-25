import {
  IsString,
  IsOptional,
  IsEnum,
  IsDate,
  IsMongoId,
  IsBoolean,
  IsArray,
  ArrayMinSize,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional, PartialType, PickType } from '@nestjs/swagger';
import { WorkersTrainingStatus } from '../../common/enums/workers-training.enum';

export class CreateWorkerTraineeDto {
  @ApiProperty({ description: 'Member ID to enroll' })
  @IsMongoId()
  member: string;

  @ApiProperty({ description: 'Cohort ID to enroll into' })
  @IsMongoId()
  cohort: string;

  @ApiPropertyOptional({ enum: WorkersTrainingStatus })
  @IsOptional()
  @IsEnum(WorkersTrainingStatus)
  status?: WorkersTrainingStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => (value ? new Date(value) : undefined))
  @IsDate()
  enrollmentDate?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  assignedMentor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class BulkEnrollDto {
  @ApiProperty({ description: 'Cohort ID' })
  @IsMongoId()
  cohort: string;

  @ApiProperty({ description: 'Array of member IDs', type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @IsMongoId({ each: true })
  members: string[];

  @ApiPropertyOptional({ enum: WorkersTrainingStatus, default: WorkersTrainingStatus.REGISTERED })
  @IsOptional()
  @IsEnum(WorkersTrainingStatus)
  status?: WorkersTrainingStatus;
}

export class UpdateWorkerTraineeDto {
  @ApiPropertyOptional({ enum: WorkersTrainingStatus })
  @IsOptional()
  @IsEnum(WorkersTrainingStatus)
  status?: WorkersTrainingStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  assignedMentor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  supervisor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  dropoutReason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];
}

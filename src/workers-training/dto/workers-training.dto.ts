import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  CohortStatus,
  CohortType,
  WorkersTrainingStatus,
} from '../../common/enums/workers-training.enum';

/** Optional fields accept null from the admin app: null clears the value. */
const unlessNull = () => ValidateIf((_o, v) => v !== null);

export class CreateCohortDto {
  @IsString() @MinLength(1) @MaxLength(120)
  name: string;

  @IsEnum(CohortType)
  type: CohortType;

  @IsDateString()
  startDate: string;

  @IsDateString()
  endDate: string;

  @IsOptional() @IsString() @MaxLength(40)
  code?: string;

  @IsOptional() @unlessNull() @IsString() @MaxLength(2000)
  description?: string | null;

  @IsOptional() @unlessNull() @IsDateString()
  registrationStartDate?: string | null;

  @IsOptional() @unlessNull() @IsDateString()
  registrationEndDate?: string | null;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(5000)
  maxParticipants?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100)
  minimumAttendance?: number;

  @IsOptional() @unlessNull() @IsString() @MaxLength(200)
  venue?: string | null;

  @IsOptional() @unlessNull() @IsString() @MaxLength(100)
  meetingDays?: string | null;

  @IsOptional() @unlessNull() @IsString() @MaxLength(50)
  meetingTime?: string | null;

  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100_000_000)
  cost?: number;

  @IsOptional() @IsArray() @ArrayMaxSize(20) @ArrayUnique() @IsMongoId({ each: true })
  facilitators?: string[];

  @IsOptional() @unlessNull() @IsMongoId()
  coordinator?: string | null;

  @IsOptional() @unlessNull() @IsString() @MaxLength(2000)
  notes?: string | null;
}

export class UpdateCohortDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120)
  name?: string;

  @IsOptional() @IsEnum(CohortType)
  type?: CohortType;

  @IsOptional() @IsDateString()
  startDate?: string;

  @IsOptional() @IsDateString()
  endDate?: string;

  @IsOptional() @unlessNull() @IsString() @MaxLength(2000)
  description?: string | null;

  @IsOptional() @unlessNull() @IsDateString()
  registrationStartDate?: string | null;

  @IsOptional() @unlessNull() @IsDateString()
  registrationEndDate?: string | null;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(5000)
  maxParticipants?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100)
  minimumAttendance?: number;

  @IsOptional() @unlessNull() @IsString() @MaxLength(200)
  venue?: string | null;

  @IsOptional() @unlessNull() @IsString() @MaxLength(100)
  meetingDays?: string | null;

  @IsOptional() @unlessNull() @IsString() @MaxLength(50)
  meetingTime?: string | null;

  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100_000_000)
  cost?: number;

  @IsOptional() @IsArray() @ArrayMaxSize(20) @ArrayUnique() @IsMongoId({ each: true })
  facilitators?: string[];

  @IsOptional() @unlessNull() @IsMongoId()
  coordinator?: string | null;

  @IsOptional() @unlessNull() @IsString() @MaxLength(2000)
  notes?: string | null;
}

export class SetCohortStatusDto {
  @IsEnum(CohortStatus)
  status: CohortStatus;
}

class PageDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit?: number;

  @IsOptional() @IsString() @MaxLength(100)
  search?: string;

  // The campus picked in the sidebar; read by @Campus().
  @IsOptional() @IsString()
  branchId?: string;

  @IsOptional() @IsString()
  branch?: string;
}

export class ListCohortsDto extends PageDto {
  @IsOptional() @IsEnum(CohortStatus)
  status?: CohortStatus;

  @IsOptional() @IsEnum(CohortType)
  type?: CohortType;

  /** current: not finished or cancelled. past: finished or cancelled. */
  @IsOptional() @IsIn(['current', 'past'])
  show?: 'current' | 'past';
}

export class SessionDto {
  @IsString() @MinLength(1) @MaxLength(120)
  title: string;

  @IsDateString()
  date: string;
}

export class MarkAttendanceDto {
  /** Trainee ids that were present. Everyone else in the cohort is absent. */
  @IsArray() @ArrayMaxSize(2000) @ArrayUnique() @IsMongoId({ each: true })
  present: string[];
}

export class EnrolDto {
  @IsMongoId()
  cohort: string;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ArrayUnique() @IsMongoId({ each: true })
  members: string[];
}

export class ListTraineesDto extends PageDto {
  @IsOptional() @IsMongoId()
  cohort?: string;

  @IsOptional() @IsEnum(WorkersTrainingStatus)
  status?: WorkersTrainingStatus;

  /** unplaced: finished but not yet in a unit. unlinked: no member record yet. */
  @IsOptional() @IsIn(['unplaced', 'unlinked'])
  show?: 'unplaced' | 'unlinked';
}

export class UpdateTraineeDto {
  @IsOptional() @IsEnum(WorkersTrainingStatus)
  status?: WorkersTrainingStatus;

  @IsOptional() @unlessNull() @IsString() @MaxLength(500)
  dropoutReason?: string | null;

  @IsOptional() @unlessNull() @IsString() @MaxLength(2000)
  notes?: string | null;
}

export class LinkMemberDto {
  @IsMongoId()
  member: string;
}

export class PlaceDto {
  @IsMongoId()
  unitId: string;
}

export class OpenCohortsDto {
  /** A campus slug. Without it, open cohorts of every campus are listed. */
  @IsOptional() @IsString() @MaxLength(80)
  campus?: string;
}

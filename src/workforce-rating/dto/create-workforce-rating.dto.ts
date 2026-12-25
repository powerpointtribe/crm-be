import {
  IsMongoId,
  IsInt,
  Min,
  Max,
  IsOptional,
  IsString,
} from 'class-validator';

export class CreateWorkforceRatingDto {
  @IsMongoId()
  memberId: string;

  @IsMongoId()
  groupId: string;

  @IsInt()
  @Min(1)
  @Max(12)
  month: number;

  @IsInt()
  @Min(2020)
  year: number;

  @IsInt()
  @Min(1)
  @Max(5)
  commitment: number;

  @IsInt()
  @Min(1)
  @Max(5)
  character: number;

  @IsInt()
  @Min(1)
  @Max(5)
  competence: number;

  @IsOptional()
  @IsString()
  commitmentNote?: string;

  @IsOptional()
  @IsString()
  characterNote?: string;

  @IsOptional()
  @IsString()
  competenceNote?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class BulkRateDto {
  @IsMongoId()
  groupId: string;

  @IsInt()
  @Min(1)
  @Max(12)
  month: number;

  @IsInt()
  @Min(2020)
  year: number;

  ratings: {
    memberId: string;
    commitment: number;
    character: number;
    competence: number;
    commitmentNote?: string;
    characterNote?: string;
    competenceNote?: string;
    notes?: string;
  }[];
}

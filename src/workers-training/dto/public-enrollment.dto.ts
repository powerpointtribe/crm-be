import {
  IsString,
  IsOptional,
  IsEmail,
  IsMongoId,
  IsBoolean,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class PublicEnrollmentDto {
  @ApiProperty({ description: 'Cohort ID to enroll into' })
  @IsMongoId()
  cohort: string;

  @ApiProperty()
  @IsString()
  firstName: string;

  @ApiProperty()
  @IsString()
  lastName: string;

  @ApiProperty()
  @IsEmail()
  email: string;

  @ApiProperty()
  @IsString()
  phone: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  emergencyContact?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  emergencyPhone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  hasTransportation?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  needsAccommodation?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  accommodationDetails?: string;
}

import { IsString, IsNotEmpty, IsOptional, IsDateString, IsNumber, Min, IsMongoId } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateSoDebtDto {
  @ApiProperty()
  @IsMongoId()
  customer: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  weeklyOrder?: string;

  @ApiProperty()
  @IsNumber()
  @Min(0)
  amount: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  description: string;

  @ApiProperty()
  @IsDateString()
  dateCreated: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

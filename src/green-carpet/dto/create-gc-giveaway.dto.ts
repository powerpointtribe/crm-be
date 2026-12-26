import { IsString, IsNotEmpty, IsOptional, IsDateString, IsNumber, Min, IsMongoId } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateGcGiveawayDto {
  @ApiProperty()
  @IsMongoId()
  weeklyOrder: string;

  @ApiProperty()
  @IsMongoId()
  product: string;

  @ApiProperty()
  @IsNumber()
  @Min(1)
  quantity: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  recipient: string;

  @ApiProperty()
  @IsNumber()
  @Min(0)
  costPrice: number;

  @ApiProperty()
  @IsDateString()
  dateGiven: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

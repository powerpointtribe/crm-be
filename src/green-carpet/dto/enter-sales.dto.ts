import { IsArray, ValidateNested, IsMongoId, IsNumber, Min, IsOptional, IsString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';

class SalesEntryInput {
  @ApiProperty()
  @IsMongoId()
  orderItemId: string;

  @ApiProperty()
  @IsNumber()
  @Min(0)
  quantitySold: number;

  @ApiProperty()
  @IsNumber()
  @Min(0)
  actualSellPrice: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class EnterSalesDto {
  @ApiProperty({ type: [SalesEntryInput] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SalesEntryInput)
  entries: SalesEntryInput[];
}

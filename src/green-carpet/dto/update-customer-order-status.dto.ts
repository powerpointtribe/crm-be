import { IsEnum, IsOptional, IsString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CustomerOrderStatus } from '../schemas/gc-customer-order.schema';

export class UpdateCustomerOrderStatusDto {
  @ApiProperty({ enum: CustomerOrderStatus })
  @IsEnum(CustomerOrderStatus)
  status: CustomerOrderStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  collectedBy?: string;
}

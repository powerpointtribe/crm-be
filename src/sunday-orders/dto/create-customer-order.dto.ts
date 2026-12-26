import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsDateString,
  IsNumber,
  Min,
  IsEnum,
  IsArray,
  ValidateNested,
  IsMongoId,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { PaymentMethod } from '../schemas/so-customer-order.schema';

class CustomerOrderItemInput {
  @ApiProperty()
  @IsMongoId()
  product: string;

  @ApiProperty()
  @IsNumber()
  @Min(1)
  quantity: number;

  @ApiProperty()
  @IsNumber()
  @Min(0)
  unitPrice: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  productName: string;
}

export class CreateCustomerOrderDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  customerName: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phoneNumber?: string;

  @ApiProperty()
  @IsDateString()
  orderDate: string;

  @ApiProperty()
  @IsNumber()
  @Min(0)
  totalAmount: number;

  @ApiProperty({ enum: PaymentMethod })
  @IsEnum(PaymentMethod)
  paymentMethod: PaymentMethod;

  @ApiProperty({ type: [CustomerOrderItemInput] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CustomerOrderItemInput)
  items: CustomerOrderItemInput[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  collectionNotes?: string;
}

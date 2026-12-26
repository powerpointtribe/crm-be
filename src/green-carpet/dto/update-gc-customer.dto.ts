import { PartialType } from '@nestjs/swagger';
import { CreateGcCustomerDto } from './create-gc-customer.dto';

export class UpdateGcCustomerDto extends PartialType(CreateGcCustomerDto) {}

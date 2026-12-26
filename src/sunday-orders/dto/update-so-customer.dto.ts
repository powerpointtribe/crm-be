import { PartialType } from '@nestjs/swagger';
import { CreateSoCustomerDto } from './create-so-customer.dto';

export class UpdateSoCustomerDto extends PartialType(CreateSoCustomerDto) {}

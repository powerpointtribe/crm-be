import { PartialType } from '@nestjs/swagger';
import { CreateGcProductDto } from './create-gc-product.dto';

export class UpdateGcProductDto extends PartialType(CreateGcProductDto) {}

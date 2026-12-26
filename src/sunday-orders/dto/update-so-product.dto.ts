import { PartialType } from '@nestjs/swagger';
import { CreateSoProductDto } from './create-so-product.dto';

export class UpdateSoProductDto extends PartialType(CreateSoProductDto) {}

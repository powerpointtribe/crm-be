import { PartialType } from '@nestjs/swagger';
import { CreateGcDebtDto } from './create-gc-debt.dto';

export class UpdateGcDebtDto extends PartialType(CreateGcDebtDto) {}

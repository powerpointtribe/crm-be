import { PartialType } from '@nestjs/swagger';
import { CreateSoDebtDto } from './create-so-debt.dto';

export class UpdateSoDebtDto extends PartialType(CreateSoDebtDto) {}

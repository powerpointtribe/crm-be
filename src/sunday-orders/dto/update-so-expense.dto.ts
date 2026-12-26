import { PartialType } from '@nestjs/swagger';
import { CreateSoExpenseDto } from './create-so-expense.dto';

export class UpdateSoExpenseDto extends PartialType(CreateSoExpenseDto) {}

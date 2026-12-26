import { PartialType } from '@nestjs/swagger';
import { CreateGcExpenseDto } from './create-gc-expense.dto';

export class UpdateGcExpenseDto extends PartialType(CreateGcExpenseDto) {}

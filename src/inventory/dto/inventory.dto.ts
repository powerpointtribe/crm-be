import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsHexColor,
  IsIn,
  IsInt,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PartialType } from '@nestjs/swagger';
import {
  InventoryCondition,
  InventoryItemKind,
  InventoryItemStatus,
  InventoryMovementType,
  InventoryUnit,
  InventoryWriteOffReason,
} from '../../common/enums/inventory.enum';

export class SaveCategoryDto {
  @IsString() @MinLength(1) @MaxLength(60)
  name: string;

  @IsOptional() @IsString() @MaxLength(200)
  description?: string;

  @IsOptional() @IsHexColor()
  color?: string;
}

export class CreateItemDto {
  @IsString() @MinLength(1) @MaxLength(120)
  name: string;

  @IsEnum(InventoryItemKind)
  kind: InventoryItemKind;

  @IsOptional() @IsMongoId()
  category?: string | null;

  @IsOptional() @IsEnum(InventoryUnit)
  unit?: InventoryUnit;

  /** Stock on hand on day one. Recorded as the first "receive". */
  @IsOptional() @IsNumber() @Min(0)
  openingQuantity?: number;

  @IsOptional() @IsNumber() @Min(0)
  reorderLevel?: number;

  /** Naira per unit. */
  @IsOptional() @IsNumber() @Min(0)
  unitCost?: number;

  @IsOptional() @IsString() @MaxLength(120)
  location?: string;

  @IsOptional() @IsMongoId()
  assignedGroup?: string | null;

  @IsOptional() @IsString() @MaxLength(120)
  supplier?: string;

  @IsOptional() @IsDateString()
  purchaseDate?: string;

  @IsOptional() @IsDateString()
  expiryDate?: string;

  @IsOptional() @IsString() @MaxLength(80)
  serialNumber?: string;

  @IsOptional() @IsEnum(InventoryCondition)
  condition?: InventoryCondition;

  @IsOptional() @IsString()
  imageUrl?: string;

  @IsOptional() @IsString() @MaxLength(1000)
  notes?: string;
}

/** Everything about an item except its stock, which only movements change. */
export class UpdateItemDto extends PartialType(CreateItemDto) {
  @IsOptional() @IsEnum(InventoryItemStatus)
  status?: InventoryItemStatus;
}

export class ListItemsDto {
  @IsOptional() @IsString()
  search?: string;

  @IsOptional() @IsMongoId()
  category?: string;

  @IsOptional() @IsEnum(InventoryItemKind)
  kind?: InventoryItemKind;

  /** low = at or below the reorder level, out = none on hand, expiring = within 30 days. */
  @IsOptional() @IsIn(['low', 'out', 'expiring', 'check'])
  stock?: 'low' | 'out' | 'expiring' | 'check';

  @IsOptional() @IsEnum(InventoryItemStatus)
  status?: InventoryItemStatus;

  @IsOptional() @IsInt() @Min(1)
  page?: number;

  @IsOptional() @IsInt() @Min(1) @Max(100)
  limit?: number;
}

export class RecordMovementDto {
  @IsMongoId()
  item: string;

  @IsEnum(InventoryMovementType)
  type: InventoryMovementType;

  /** Units moved. For a count (adjust) this is the number counted. */
  @IsNumber() @Min(0)
  quantity: number;

  @IsOptional() @IsDateString()
  date?: string;

  @IsOptional() @IsString() @MaxLength(500)
  note?: string;

  @IsOptional() @IsString() @MaxLength(80)
  reference?: string;

  // receive
  @IsOptional() @IsNumber() @Min(0)
  unitCost?: number;

  @IsOptional() @IsString() @MaxLength(120)
  supplier?: string;

  // issue
  @IsOptional() @IsMongoId()
  issuedTo?: string;

  @IsOptional() @IsString() @MaxLength(120)
  issuedToName?: string;

  @IsOptional() @IsMongoId()
  issuedToGroup?: string;

  @IsOptional() @IsBoolean()
  returnable?: boolean;

  @IsOptional() @IsDateString()
  dueDate?: string;

  // return
  @IsOptional() @IsMongoId()
  issue?: string;

  // write-off
  @IsOptional() @IsEnum(InventoryWriteOffReason)
  reason?: InventoryWriteOffReason;
}

export class ListMovementsDto {
  @IsOptional() @IsMongoId()
  item?: string;

  @IsOptional() @IsEnum(InventoryMovementType)
  type?: InventoryMovementType;

  @IsOptional() @IsDateString()
  from?: string;

  @IsOptional() @IsDateString()
  to?: string;

  @IsOptional() @IsInt() @Min(1)
  page?: number;

  @IsOptional() @IsInt() @Min(1) @Max(100)
  limit?: number;
}

export class ListLoansDto {
  @IsOptional() @IsIn(['overdue'])
  only?: 'overdue';

  @IsOptional() @IsMongoId()
  item?: string;

  @IsOptional() @IsInt() @Min(1)
  page?: number;

  @IsOptional() @IsInt() @Min(1) @Max(100)
  limit?: number;
}

export class SetCheckReminderDto {
  /** The day to be reminded, YYYY-MM-DD. Today or later. */
  @IsDateString()
  date: string;

  @IsOptional() @IsString() @MaxLength(200)
  note?: string;
}

export class RecordCheckDto {
  /** What state the item was found in. Left out, the condition stays as it is. */
  @IsOptional() @IsEnum(InventoryCondition)
  condition?: InventoryCondition;

  @IsOptional() @IsString() @MaxLength(300)
  note?: string;

  /** Set to be reminded again, YYYY-MM-DD. */
  @IsOptional() @IsDateString()
  nextDate?: string;
}

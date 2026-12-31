import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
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
  ValidateIf,
} from 'class-validator';
import { PartialType } from '@nestjs/swagger';

export class SaveBookCategoryDto {
  @IsString() @MinLength(1) @MaxLength(60)
  name: string;

  @IsOptional() @IsString() @MaxLength(200)
  description?: string;

  @IsOptional() @IsHexColor()
  color?: string;
}

export class CreateBookDto {
  @IsString() @MinLength(1) @MaxLength(200)
  title: string;

  @IsString() @MinLength(1) @MaxLength(120)
  author: string;

  @IsOptional() @IsString() @MaxLength(20)
  isbn?: string;

  @IsOptional() @IsString() @MaxLength(2000)
  description?: string;

  @IsOptional() @IsString() @MaxLength(500)
  coverImage?: string;

  /** A category id, or '' / null for none. */
  @IsOptional() @ValidateIf((_o, v) => v !== '' && v !== null) @IsMongoId()
  category?: string | null;

  @IsOptional() @IsString() @MaxLength(120)
  publisher?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(2200)
  publishedYear?: number;

  @IsOptional() @IsString() @MaxLength(120)
  location?: string;

  /** Copies owned. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000)
  totalQuantity?: number;

  /** Naira. */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
  price?: number;

  @IsOptional() @IsBoolean()
  showOnWebsite?: boolean;
}

export class UpdateBookDto extends PartialType(CreateBookDto) {
  @IsOptional() @IsBoolean()
  archived?: boolean;
}

export class ListBooksDto {
  @IsOptional() @IsString() @MaxLength(100)
  search?: string;

  @IsOptional() @IsMongoId()
  category?: string;

  /** available = a copy is on the shelf, out = every copy is lent, website = listed publicly. */
  @IsOptional() @IsIn(['available', 'out', 'website', 'archived'])
  show?: 'available' | 'out' | 'website' | 'archived';

  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit?: number;
}

export class BorrowDto {
  @IsMongoId()
  book: string;

  @IsMongoId()
  member: string;

  /** Left out, the book is due in two weeks. */
  @IsOptional() @IsDateString()
  dueDate?: string;

  @IsOptional() @IsString() @MaxLength(300)
  notes?: string;
}

export class ReturnDto {
  /** The copy is not coming back: the loan closes and the library owns one fewer. */
  @IsOptional() @IsBoolean()
  lost?: boolean;

  @IsOptional() @IsString() @MaxLength(300)
  note?: string;
}

export class RenewDto {
  @IsDateString()
  dueDate: string;
}

export class ListLoansDto {
  /** out = still with the member, overdue = out past the due date. */
  @IsOptional() @IsIn(['out', 'overdue', 'returned', 'lost'])
  status?: 'out' | 'overdue' | 'returned' | 'lost';

  @IsOptional() @IsMongoId()
  book?: string;

  @IsOptional() @IsMongoId()
  member?: string;

  /** Matches the book title or the member's name. */
  @IsOptional() @IsString() @MaxLength(100)
  search?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit?: number;
}

/** What the public website may ask for. */
export class PublicBooksDto {
  /** A campus slug, to show one campus's shelf. */
  @IsOptional() @IsString() @MaxLength(80)
  campus?: string;

  @IsOptional() @IsString() @MaxLength(60)
  category?: string;

  @IsOptional() @IsString() @MaxLength(100)
  search?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(48)
  limit?: number;
}

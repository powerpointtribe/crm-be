import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Campus } from '../common/decorators/campus.decorator';
import { Public } from '../common/decorators/public.decorator';
import { ResponseUtil } from '../common/utils/response.util';
import { idOf } from '../common/utils/object-id.util';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { PermissionGuard } from '../roles/guards/permission.guard';
import {
  BorrowDto,
  CreateBookDto,
  ListBooksDto,
  ListLoansDto,
  PublicBooksDto,
  RenewDto,
  ReturnDto,
  SaveBookCategoryDto,
  UpdateBookDto,
} from './dto/library.dto';
import { CampusScope, LibraryService } from './library.service';
import { LibraryPermission } from './permissions';

/** The caller's own campus, and whether they may work in any other. */
function scopeOf(req: any): CampusScope {
  return {
    own: idOf(req.user?.branch),
    all: (req.userPermissions || []).includes('branches:view-all'),
  };
}

@ApiTags('library')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('library')
export class LibraryController {
  constructor(private readonly library: LibraryService) {}

  @Get('summary')
  @RequirePermission(LibraryPermission.VIEW_BOOKS)
  @ApiOperation({ summary: 'Shelf totals, books out and overdue for a campus' })
  async summary(@Campus() campus: string) {
    return { data: await this.library.summary(campus) };
  }

  // ─── Categories ───────────────────────────────────────────

  @Get('categories')
  @RequirePermission(LibraryPermission.VIEW_BOOKS)
  async listCategories(@Campus() campus: string) {
    return { data: await this.library.listCategories(campus) };
  }

  @Post('categories')
  @RequirePermission(LibraryPermission.CREATE_CATEGORY)
  async createCategory(@Campus() campus: string, @Body() dto: SaveBookCategoryDto, @Req() req: any) {
    return { data: await this.library.createCategory(campus, dto, req.user) };
  }

  @Patch('categories/:id')
  @RequirePermission(LibraryPermission.UPDATE_CATEGORY)
  async updateCategory(@Param('id') id: string, @Body() dto: SaveBookCategoryDto, @Req() req: any) {
    return { data: await this.library.updateCategory(id, dto, scopeOf(req)) };
  }

  @Delete('categories/:id')
  @RequirePermission(LibraryPermission.DELETE_CATEGORY)
  async removeCategory(@Param('id') id: string, @Req() req: any) {
    await this.library.removeCategory(id, scopeOf(req));
    return { data: { deleted: true } };
  }

  // ─── Books ────────────────────────────────────────────────

  @Get('books')
  @RequirePermission(LibraryPermission.VIEW_BOOKS)
  async listBooks(@Campus() campus: string, @Query() query: ListBooksDto) {
    return this.library.listBooks(campus, query);
  }

  @Post('books')
  @RequirePermission(LibraryPermission.CREATE_BOOK)
  async createBook(@Campus() campus: string, @Body() dto: CreateBookDto, @Req() req: any) {
    return { data: await this.library.createBook(campus, dto, req.user) };
  }

  @Get('books/:id')
  @RequirePermission(LibraryPermission.VIEW_BOOKS)
  async getBook(@Param('id') id: string, @Req() req: any) {
    return { data: await this.library.getBook(id, scopeOf(req)) };
  }

  @Patch('books/:id')
  @RequirePermission(LibraryPermission.UPDATE_BOOK)
  async updateBook(@Param('id') id: string, @Body() dto: UpdateBookDto, @Req() req: any) {
    return { data: await this.library.updateBook(id, dto, scopeOf(req), req.user) };
  }

  @Delete('books/:id')
  @RequirePermission(LibraryPermission.DELETE_BOOK)
  @ApiOperation({ summary: 'Delete a book that was never borrowed, otherwise archive it' })
  async removeBook(@Param('id') id: string, @Req() req: any) {
    return { data: await this.library.removeBook(id, scopeOf(req), req.user) };
  }

  // ─── Loans ────────────────────────────────────────────────

  @Get('loans')
  @RequirePermission(LibraryPermission.VIEW_BORROWINGS)
  @ApiOperation({ summary: 'Loans of a campus: out, overdue, returned or lost; by book or member' })
  async listLoans(@Campus() campus: string, @Query() query: ListLoansDto) {
    return this.library.listLoans(campus, query);
  }

  @Post('loans')
  @RequirePermission(LibraryPermission.CREATE_BORROWING)
  @ApiOperation({ summary: 'Lend one copy of a book to a member' })
  async borrow(@Body() dto: BorrowDto, @Req() req: any) {
    return { data: await this.library.borrow(dto, scopeOf(req), req.user) };
  }

  @Post('loans/:id/return')
  @RequirePermission(LibraryPermission.RETURN_BOOK)
  @ApiOperation({ summary: 'Record a return, or that the copy was lost' })
  async returnLoan(@Param('id') id: string, @Body() dto: ReturnDto, @Req() req: any) {
    return { data: await this.library.returnLoan(id, dto, scopeOf(req), req.user) };
  }

  @Post('loans/:id/renew')
  @RequirePermission(LibraryPermission.CREATE_BORROWING)
  @ApiOperation({ summary: 'Push the due date back' })
  async renew(@Param('id') id: string, @Body() dto: RenewDto, @Req() req: any) {
    return { data: await this.library.renew(id, dto, scopeOf(req), req.user) };
  }
}

/**
 * The website's book shelf. No sign-in. Throttling is skipped for the same
 * reason as the other website reads: the website server calls on behalf of
 * every visitor from one address, and caches the answer.
 */
@ApiTags('Website (public)')
@Public()
@SkipThrottle()
@Controller('website/public/library')
export class LibraryPublicController {
  constructor(private readonly library: LibraryService) {}

  @Get('books')
  @ApiOperation({ summary: 'Books the campuses chose to show on the website' })
  async books(@Query() query: PublicBooksDto) {
    return ResponseUtil.success(await this.library.publicBooks(query), 'Books retrieved');
  }
}

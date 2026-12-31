import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Campus } from '../common/decorators/campus.decorator';
import { InventoryMovementType } from '../common/enums/inventory.enum';
import { idOf } from '../common/utils/object-id.util';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { PermissionGuard } from '../roles/guards/permission.guard';
import {
  CreateItemDto,
  ListItemsDto,
  ListLoansDto,
  ListMovementsDto,
  RecordCheckDto,
  RecordMovementDto,
  SaveCategoryDto,
  SetCheckReminderDto,
  UpdateItemDto,
} from './dto/inventory.dto';
import { CampusScope, InventoryService } from './inventory.service';
import { InventoryPermission } from './permissions';

/** The caller's own campus, and whether they may work in any other. */
function scopeOf(req: any): CampusScope {
  return {
    own: idOf(req.user?.branch),
    all: (req.userPermissions || []).includes('branches:view-all'),
  };
}

@ApiTags('inventory')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  // ─── Summary ──────────────────────────────────────────────

  @Get('summary')
  @RequirePermission(InventoryPermission.VIEW_ITEMS)
  @ApiOperation({ summary: 'Stock totals, warnings and value for a campus' })
  async summary(@Campus() campus: string) {
    return { data: await this.inventory.summary(campus) };
  }

  // ─── Categories ───────────────────────────────────────────

  @Get('categories')
  @RequirePermission(InventoryPermission.VIEW_ITEMS)
  async listCategories(@Campus() campus: string) {
    return { data: await this.inventory.listCategories(campus) };
  }

  @Post('categories')
  @RequirePermission(InventoryPermission.CREATE_CATEGORY)
  async createCategory(@Campus() campus: string, @Body() dto: SaveCategoryDto, @Req() req: any) {
    return { data: await this.inventory.createCategory(campus, dto, req.user) };
  }

  @Patch('categories/:id')
  @RequirePermission(InventoryPermission.UPDATE_CATEGORY)
  async updateCategory(@Param('id') id: string, @Body() dto: SaveCategoryDto, @Req() req: any) {
    return { data: await this.inventory.updateCategory(id, dto, scopeOf(req)) };
  }

  @Delete('categories/:id')
  @RequirePermission(InventoryPermission.DELETE_CATEGORY)
  async removeCategory(@Param('id') id: string, @Req() req: any) {
    await this.inventory.removeCategory(id, scopeOf(req));
    return { data: { deleted: true } };
  }

  // ─── Items ────────────────────────────────────────────────

  @Get('items')
  @RequirePermission(InventoryPermission.VIEW_ITEMS)
  async listItems(@Campus() campus: string, @Query() query: ListItemsDto) {
    return this.inventory.listItems(campus, query);
  }

  @Get('items/export')
  @RequirePermission(InventoryPermission.EXPORT_INVENTORY)
  @ApiOperation({ summary: 'Every active item of a campus, for a spreadsheet' })
  async exportItems(@Campus() campus: string) {
    return { data: await this.inventory.exportItems(campus) };
  }

  @Post('items')
  @RequirePermission(InventoryPermission.CREATE_ITEM)
  async createItem(@Campus() campus: string, @Body() dto: CreateItemDto, @Req() req: any) {
    return { data: await this.inventory.createItem(campus, dto, req.user) };
  }

  @Get('items/:id')
  @RequirePermission(InventoryPermission.VIEW_ITEMS)
  async getItem(@Param('id') id: string, @Req() req: any) {
    return { data: await this.inventory.getItem(id, scopeOf(req)) };
  }

  @Patch('items/:id')
  @RequirePermission(InventoryPermission.UPDATE_ITEM)
  async updateItem(@Param('id') id: string, @Body() dto: UpdateItemDto, @Req() req: any) {
    return { data: await this.inventory.updateItem(id, dto, scopeOf(req), req.user) };
  }

  @Delete('items/:id')
  @RequirePermission(InventoryPermission.DELETE_ITEM)
  @ApiOperation({ summary: 'Delete an item that never moved, otherwise archive it' })
  async removeItem(@Param('id') id: string, @Req() req: any) {
    return { data: await this.inventory.removeItem(id, scopeOf(req), req.user) };
  }

  // ─── Check reminders ──────────────────────────────────────

  @Put('items/:id/check-reminder')
  @RequirePermission(InventoryPermission.VIEW_ITEMS)
  @ApiOperation({ summary: 'Remind me to check this item on a given day' })
  async setCheckReminder(@Param('id') id: string, @Body() dto: SetCheckReminderDto, @Req() req: any) {
    return { data: await this.inventory.setCheckReminder(id, dto, scopeOf(req), req.user) };
  }

  @Delete('items/:id/check-reminder')
  @RequirePermission(InventoryPermission.VIEW_ITEMS)
  async clearCheckReminder(@Param('id') id: string, @Req() req: any) {
    return { data: await this.inventory.clearCheckReminder(id, scopeOf(req)) };
  }

  @Post('items/:id/checks')
  @RequirePermission(InventoryPermission.VIEW_ITEMS)
  @ApiOperation({ summary: 'Record that the item was checked, and its condition' })
  async recordCheck(@Param('id') id: string, @Body() dto: RecordCheckDto, @Req() req: any) {
    return { data: await this.inventory.recordCheck(id, dto, scopeOf(req), req.user) };
  }

  // ─── Movements ────────────────────────────────────────────

  @Get('movements')
  @RequirePermission(InventoryPermission.VIEW_MOVEMENTS)
  async listMovements(@Campus() campus: string, @Query() query: ListMovementsDto) {
    return this.inventory.listMovements(campus, query);
  }

  @Get('loans')
  @RequirePermission(InventoryPermission.VIEW_MOVEMENTS)
  @ApiOperation({ summary: 'Issues that still have units out' })
  async listLoans(@Campus() campus: string, @Query() query: ListLoansDto) {
    return this.inventory.listLoans(campus, query);
  }

  @Post('movements')
  @RequirePermission(InventoryPermission.RECORD_MOVEMENT)
  @ApiOperation({ summary: 'Receive, issue, return, count or write off stock' })
  async recordMovement(@Body() dto: RecordMovementDto, @Req() req: any) {
    // Overwriting the count is a stronger act than moving stock in or out.
    if (
      dto.type === InventoryMovementType.ADJUST &&
      !(req.userPermissions || []).includes(InventoryPermission.ADJUST_STOCK)
    ) {
      throw new ForbiddenException('You do not have permission to correct stock counts');
    }
    return { data: await this.inventory.recordMovement(dto, scopeOf(req), req.user) };
  }
}

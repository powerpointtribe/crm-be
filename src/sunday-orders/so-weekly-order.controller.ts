import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  UseGuards,
  Req,
  UseInterceptors,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { SoWeeklyOrderService } from './so-weekly-order.service';
import { CreateWeeklyOrderDto } from './dto/create-weekly-order.dto';
import { UpdateWeeklyOrderDto } from './dto/update-weekly-order.dto';
import { EnterSalesDto } from './dto/enter-sales.dto';
import { SoWeeklyOrderQueryDto } from './dto/so-query.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../roles/guards/permission.guard';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { SundayOrdersPermission } from './permissions';
import { Audit } from '../common/decorators/audit.decorator';
import { AuditInterceptor } from '../common/interceptors/audit.interceptor';
import { AuditAction, AuditEntity } from '../common/enums/audit-action.enum';

@ApiTags('sunday-orders-weekly-orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionGuard)
@UseInterceptors(AuditInterceptor)
@Controller('sunday-orders/weekly-orders')
export class SoWeeklyOrderController {
  constructor(private readonly service: SoWeeklyOrderService) {}

  @Post()
  @RequirePermission(SundayOrdersPermission.CREATE_WEEKLY_ORDER)
  @Audit({ action: AuditAction.CREATE, entity: AuditEntity.SO_WEEKLY_ORDER, description: 'Created weekly order' })
  async create(@Body() dto: CreateWeeklyOrderDto, @Req() req: any) {
    try {
      return await this.service.create(dto, req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to create weekly order',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get()
  @RequirePermission(SundayOrdersPermission.VIEW_WEEKLY_ORDERS)
  async findAll(@Query() queryDto: SoWeeklyOrderQueryDto, @Req() req: any): Promise<any> {
    try {
      return await this.service.findAll(queryDto, req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve weekly orders',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('current-week')
  @RequirePermission(SundayOrdersPermission.VIEW_WEEKLY_ORDERS)
  async getCurrentWeek(@Req() req: any) {
    try {
      return await this.service.getCurrentWeek(req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve current week order',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post('copy-from-previous')
  @RequirePermission(SundayOrdersPermission.CREATE_WEEKLY_ORDER)
  @Audit({ action: AuditAction.CREATE, entity: AuditEntity.SO_WEEKLY_ORDER, description: 'Copied weekly order from previous' })
  async copyFromPrevious(@Req() req: any): Promise<any> {
    try {
      return await this.service.copyFromPrevious(req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to copy from previous order',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get(':id')
  @RequirePermission(SundayOrdersPermission.VIEW_WEEKLY_ORDERS)
  async findOne(@Param('id') id: string) {
    try {
      return await this.service.getOrderDetail(id);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve weekly order',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Patch(':id')
  @RequirePermission(SundayOrdersPermission.UPDATE_WEEKLY_ORDER)
  @Audit({ action: AuditAction.UPDATE, entity: AuditEntity.SO_WEEKLY_ORDER, description: 'Updated weekly order' })
  async update(@Param('id') id: string, @Body() dto: UpdateWeeklyOrderDto) {
    try {
      return await this.service.update(id, dto);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to update weekly order',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Delete(':id')
  @RequirePermission(SundayOrdersPermission.DELETE_WEEKLY_ORDER)
  @Audit({ action: AuditAction.DELETE, entity: AuditEntity.SO_WEEKLY_ORDER, description: 'Deleted weekly order' })
  async remove(@Param('id') id: string) {
    try {
      return await this.service.remove(id);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to delete weekly order',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post(':id/enter-sales')
  @RequirePermission(SundayOrdersPermission.ENTER_SALES)
  @Audit({ action: AuditAction.UPDATE, entity: AuditEntity.SO_SALES_ENTRY, description: 'Entered sales data' })
  async enterSales(@Param('id') id: string, @Body() dto: EnterSalesDto) {
    try {
      return await this.service.enterSales(id, dto);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to enter sales',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get(':id/sales-summary')
  @RequirePermission(SundayOrdersPermission.VIEW_WEEKLY_ORDERS)
  async getSalesSummary(@Param('id') id: string) {
    try {
      return await this.service.getSalesSummary(id);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve sales summary',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}

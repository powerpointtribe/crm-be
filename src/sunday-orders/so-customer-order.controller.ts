import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Query,
  UseGuards,
  Req,
  UseInterceptors,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { SoCustomerOrderService } from './so-customer-order.service';
import { CreateCustomerOrderDto } from './dto/create-customer-order.dto';
import { UpdateCustomerOrderStatusDto } from './dto/update-customer-order-status.dto';
import { SoCustomerOrderQueryDto } from './dto/so-query.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../roles/guards/permission.guard';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { SundayOrdersPermission } from './permissions';
import { Audit } from '../common/decorators/audit.decorator';
import { AuditInterceptor } from '../common/interceptors/audit.interceptor';
import { AuditAction, AuditEntity } from '../common/enums/audit-action.enum';

@ApiTags('sunday-orders-customer-orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionGuard)
@UseInterceptors(AuditInterceptor)
@Controller('sunday-orders/customer-orders')
export class SoCustomerOrderController {
  constructor(private readonly service: SoCustomerOrderService) {}

  @Post()
  @RequirePermission(SundayOrdersPermission.CREATE_CUSTOMER_ORDER)
  @Audit({ action: AuditAction.CREATE, entity: AuditEntity.SO_CUSTOMER_ORDER, description: 'Created customer order' })
  async create(@Body() dto: CreateCustomerOrderDto, @Req() req: any) {
    try {
      return await this.service.create(dto, req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to create customer order',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get()
  @RequirePermission(SundayOrdersPermission.VIEW_CUSTOMER_ORDERS)
  async findAll(@Query() queryDto: SoCustomerOrderQueryDto, @Req() req: any) {
    try {
      return await this.service.findAll(queryDto, req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve customer orders',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('status-counts')
  @RequirePermission(SundayOrdersPermission.VIEW_CUSTOMER_ORDERS)
  async getStatusCounts(@Req() req: any) {
    try {
      return await this.service.getStatusCounts(req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve status counts',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('daily-summary')
  @RequirePermission(SundayOrdersPermission.VIEW_CUSTOMER_ORDERS)
  async getDailySummary(@Req() req: any) {
    try {
      return await this.service.getDailySummary(req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve daily summary',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get(':id')
  @RequirePermission(SundayOrdersPermission.VIEW_CUSTOMER_ORDERS)
  async findOne(@Param('id') id: string) {
    try {
      return await this.service.findOne(id);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve customer order',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Patch(':id/update-status')
  @RequirePermission(SundayOrdersPermission.UPDATE_CUSTOMER_ORDER)
  @Audit({ action: AuditAction.UPDATE, entity: AuditEntity.SO_CUSTOMER_ORDER, description: 'Updated customer order status' })
  async updateStatus(@Param('id') id: string, @Body() dto: UpdateCustomerOrderStatusDto) {
    try {
      return await this.service.updateStatus(id, dto);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to update customer order status',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}

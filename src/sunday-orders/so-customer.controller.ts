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
import { SoCustomerService } from './so-customer.service';
import { CreateSoCustomerDto } from './dto/create-so-customer.dto';
import { UpdateSoCustomerDto } from './dto/update-so-customer.dto';
import { SoQueryDto } from './dto/so-query.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../roles/guards/permission.guard';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { SundayOrdersPermission } from './permissions';
import { Audit } from '../common/decorators/audit.decorator';
import { AuditInterceptor } from '../common/interceptors/audit.interceptor';
import { AuditAction, AuditEntity } from '../common/enums/audit-action.enum';

@ApiTags('sunday-orders-customers')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionGuard)
@UseInterceptors(AuditInterceptor)
@Controller('sunday-orders/customers')
export class SoCustomerController {
  constructor(private readonly service: SoCustomerService) {}

  @Post()
  @RequirePermission(SundayOrdersPermission.MANAGE_CUSTOMERS)
  @Audit({ action: AuditAction.CREATE, entity: AuditEntity.SO_CUSTOMER, description: 'Created sunday orders customer' })
  async create(@Body() dto: CreateSoCustomerDto, @Req() req: any) {
    try {
      return await this.service.create(dto, req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to create customer',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get()
  @RequirePermission(SundayOrdersPermission.VIEW_CUSTOMERS)
  async findAll(@Query() queryDto: SoQueryDto, @Req() req: any) {
    try {
      return await this.service.findAll(queryDto, req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve customers',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get(':id')
  @RequirePermission(SundayOrdersPermission.VIEW_CUSTOMERS)
  async findOne(@Param('id') id: string) {
    try {
      return await this.service.findOne(id);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve customer',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Patch(':id')
  @RequirePermission(SundayOrdersPermission.MANAGE_CUSTOMERS)
  @Audit({ action: AuditAction.UPDATE, entity: AuditEntity.SO_CUSTOMER, description: 'Updated sunday orders customer' })
  async update(@Param('id') id: string, @Body() dto: UpdateSoCustomerDto) {
    try {
      return await this.service.update(id, dto);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to update customer',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Delete(':id')
  @RequirePermission(SundayOrdersPermission.MANAGE_CUSTOMERS)
  @Audit({ action: AuditAction.DELETE, entity: AuditEntity.SO_CUSTOMER, description: 'Deleted sunday orders customer' })
  async remove(@Param('id') id: string) {
    try {
      return await this.service.remove(id);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to delete customer',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get(':id/debts')
  @RequirePermission(SundayOrdersPermission.VIEW_DEBTS)
  async getCustomerDebts(@Param('id') id: string) {
    try {
      return await this.service.getCustomerDebts(id);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve customer debts',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}

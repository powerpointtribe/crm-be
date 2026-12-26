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
import { GcCustomerService } from './gc-customer.service';
import { CreateGcCustomerDto } from './dto/create-gc-customer.dto';
import { UpdateGcCustomerDto } from './dto/update-gc-customer.dto';
import { GcQueryDto } from './dto/gc-query.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../roles/guards/permission.guard';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { GreenCarpetPermission } from './permissions';
import { Audit } from '../common/decorators/audit.decorator';
import { AuditInterceptor } from '../common/interceptors/audit.interceptor';
import { AuditAction, AuditEntity } from '../common/enums/audit-action.enum';

@ApiTags('green-carpet-customers')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionGuard)
@UseInterceptors(AuditInterceptor)
@Controller('green-carpet/customers')
export class GcCustomerController {
  constructor(private readonly service: GcCustomerService) {}

  @Post()
  @RequirePermission(GreenCarpetPermission.MANAGE_CUSTOMERS)
  @Audit({ action: AuditAction.CREATE, entity: AuditEntity.GC_CUSTOMER, description: 'Created green carpet customer' })
  async create(@Body() dto: CreateGcCustomerDto, @Req() req: any) {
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
  @RequirePermission(GreenCarpetPermission.VIEW_CUSTOMERS)
  async findAll(@Query() queryDto: GcQueryDto, @Req() req: any) {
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
  @RequirePermission(GreenCarpetPermission.VIEW_CUSTOMERS)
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
  @RequirePermission(GreenCarpetPermission.MANAGE_CUSTOMERS)
  @Audit({ action: AuditAction.UPDATE, entity: AuditEntity.GC_CUSTOMER, description: 'Updated green carpet customer' })
  async update(@Param('id') id: string, @Body() dto: UpdateGcCustomerDto) {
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
  @RequirePermission(GreenCarpetPermission.MANAGE_CUSTOMERS)
  @Audit({ action: AuditAction.DELETE, entity: AuditEntity.GC_CUSTOMER, description: 'Deleted green carpet customer' })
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
  @RequirePermission(GreenCarpetPermission.VIEW_DEBTS)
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

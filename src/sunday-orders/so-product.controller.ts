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
import { SoProductService } from './so-product.service';
import { CreateSoProductDto } from './dto/create-so-product.dto';
import { UpdateSoProductDto } from './dto/update-so-product.dto';
import { SoQueryDto } from './dto/so-query.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../roles/guards/permission.guard';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { SundayOrdersPermission } from './permissions';
import { Audit } from '../common/decorators/audit.decorator';
import { AuditInterceptor } from '../common/interceptors/audit.interceptor';
import { AuditAction, AuditEntity } from '../common/enums/audit-action.enum';

@ApiTags('sunday-orders-products')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionGuard)
@UseInterceptors(AuditInterceptor)
@Controller('sunday-orders/products')
export class SoProductController {
  constructor(private readonly service: SoProductService) {}

  @Post()
  @RequirePermission(SundayOrdersPermission.CREATE_PRODUCT)
  @Audit({ action: AuditAction.CREATE, entity: AuditEntity.SO_PRODUCT, description: 'Created sunday orders product' })
  async create(@Body() dto: CreateSoProductDto, @Req() req: any) {
    try {
      return await this.service.create(dto, req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to create product',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get()
  @RequirePermission(SundayOrdersPermission.VIEW_PRODUCTS)
  async findAll(@Query() queryDto: SoQueryDto, @Req() req: any): Promise<any> {
    try {
      return await this.service.findAll(queryDto, req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve products',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('with-stock')
  @RequirePermission(SundayOrdersPermission.VIEW_PRODUCTS)
  async findWithStock(@Req() req: any): Promise<any[]> {
    try {
      return await this.service.findWithStock(req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve products with stock',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get(':id')
  @RequirePermission(SundayOrdersPermission.VIEW_PRODUCTS)
  async findOne(@Param('id') id: string) {
    try {
      return await this.service.findOne(id);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve product',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Patch(':id')
  @RequirePermission(SundayOrdersPermission.UPDATE_PRODUCT)
  @Audit({ action: AuditAction.UPDATE, entity: AuditEntity.SO_PRODUCT, description: 'Updated sunday orders product' })
  async update(@Param('id') id: string, @Body() dto: UpdateSoProductDto) {
    try {
      return await this.service.update(id, dto);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to update product',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Delete(':id')
  @RequirePermission(SundayOrdersPermission.DELETE_PRODUCT)
  @Audit({ action: AuditAction.DELETE, entity: AuditEntity.SO_PRODUCT, description: 'Soft-deleted sunday orders product' })
  async remove(@Param('id') id: string) {
    try {
      return await this.service.softDelete(id);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to delete product',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}

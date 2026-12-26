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
import { GcProductService } from './gc-product.service';
import { CreateGcProductDto } from './dto/create-gc-product.dto';
import { UpdateGcProductDto } from './dto/update-gc-product.dto';
import { GcQueryDto } from './dto/gc-query.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../roles/guards/permission.guard';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { GreenCarpetPermission } from './permissions';
import { Audit } from '../common/decorators/audit.decorator';
import { AuditInterceptor } from '../common/interceptors/audit.interceptor';
import { AuditAction, AuditEntity } from '../common/enums/audit-action.enum';

@ApiTags('green-carpet-products')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionGuard)
@UseInterceptors(AuditInterceptor)
@Controller('green-carpet/products')
export class GcProductController {
  constructor(private readonly service: GcProductService) {}

  @Post()
  @RequirePermission(GreenCarpetPermission.CREATE_PRODUCT)
  @Audit({ action: AuditAction.CREATE, entity: AuditEntity.GC_PRODUCT, description: 'Created green carpet product' })
  async create(@Body() dto: CreateGcProductDto, @Req() req: any) {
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
  @RequirePermission(GreenCarpetPermission.VIEW_PRODUCTS)
  async findAll(@Query() queryDto: GcQueryDto, @Req() req: any): Promise<any> {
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
  @RequirePermission(GreenCarpetPermission.VIEW_PRODUCTS)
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
  @RequirePermission(GreenCarpetPermission.VIEW_PRODUCTS)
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
  @RequirePermission(GreenCarpetPermission.UPDATE_PRODUCT)
  @Audit({ action: AuditAction.UPDATE, entity: AuditEntity.GC_PRODUCT, description: 'Updated green carpet product' })
  async update(@Param('id') id: string, @Body() dto: UpdateGcProductDto) {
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
  @RequirePermission(GreenCarpetPermission.DELETE_PRODUCT)
  @Audit({ action: AuditAction.DELETE, entity: AuditEntity.GC_PRODUCT, description: 'Soft-deleted green carpet product' })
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

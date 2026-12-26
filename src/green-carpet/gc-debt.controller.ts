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
import { GcDebtService } from './gc-debt.service';
import { CreateGcDebtDto } from './dto/create-gc-debt.dto';
import { UpdateGcDebtDto } from './dto/update-gc-debt.dto';
import { MakeDebtPaymentDto } from './dto/make-debt-payment.dto';
import { GcDebtQueryDto } from './dto/gc-query.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../roles/guards/permission.guard';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { GreenCarpetPermission } from './permissions';
import { Audit } from '../common/decorators/audit.decorator';
import { AuditInterceptor } from '../common/interceptors/audit.interceptor';
import { AuditAction, AuditEntity } from '../common/enums/audit-action.enum';

@ApiTags('green-carpet-debts')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionGuard)
@UseInterceptors(AuditInterceptor)
@Controller('green-carpet/debts')
export class GcDebtController {
  constructor(private readonly service: GcDebtService) {}

  @Post()
  @RequirePermission(GreenCarpetPermission.MANAGE_DEBTS)
  @Audit({ action: AuditAction.CREATE, entity: AuditEntity.GC_DEBT, description: 'Created debt record' })
  async create(@Body() dto: CreateGcDebtDto, @Req() req: any) {
    try {
      return await this.service.create(dto, req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to create debt',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get()
  @RequirePermission(GreenCarpetPermission.VIEW_DEBTS)
  async findAll(@Query() queryDto: GcDebtQueryDto, @Req() req: any) {
    try {
      return await this.service.findAll(queryDto, req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve debts',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('outstanding')
  @RequirePermission(GreenCarpetPermission.VIEW_DEBTS)
  async getOutstanding(@Req() req: any) {
    try {
      return await this.service.getOutstanding(req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve outstanding debts',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('summary')
  @RequirePermission(GreenCarpetPermission.VIEW_DEBTS)
  async getSummary(@Req() req: any) {
    try {
      return await this.service.getSummary(req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve debt summary',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get(':id')
  @RequirePermission(GreenCarpetPermission.VIEW_DEBTS)
  async findOne(@Param('id') id: string) {
    try {
      return await this.service.findOne(id);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve debt',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Patch(':id')
  @RequirePermission(GreenCarpetPermission.MANAGE_DEBTS)
  @Audit({ action: AuditAction.UPDATE, entity: AuditEntity.GC_DEBT, description: 'Updated debt record' })
  async update(@Param('id') id: string, @Body() dto: UpdateGcDebtDto) {
    try {
      return await this.service.update(id, dto);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to update debt',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Delete(':id')
  @RequirePermission(GreenCarpetPermission.MANAGE_DEBTS)
  @Audit({ action: AuditAction.DELETE, entity: AuditEntity.GC_DEBT, description: 'Deleted debt record' })
  async remove(@Param('id') id: string) {
    try {
      return await this.service.remove(id);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to delete debt',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Post(':id/make-payment')
  @RequirePermission(GreenCarpetPermission.MANAGE_DEBTS)
  @Audit({ action: AuditAction.UPDATE, entity: AuditEntity.GC_DEBT, description: 'Made debt payment' })
  async makePayment(@Param('id') id: string, @Body() dto: MakeDebtPaymentDto) {
    try {
      return await this.service.makePayment(id, dto);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to make payment',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}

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
import { GcTrackingService } from './gc-tracking.service';
import { CreateGcGiveawayDto } from './dto/create-gc-giveaway.dto';
import { UpdateGcGiveawayDto } from './dto/update-gc-giveaway.dto';
import { CreateGcExpenseDto } from './dto/create-gc-expense.dto';
import { UpdateGcExpenseDto } from './dto/update-gc-expense.dto';
import { GcQueryDto } from './dto/gc-query.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../roles/guards/permission.guard';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { GreenCarpetPermission } from './permissions';
import { Audit } from '../common/decorators/audit.decorator';
import { AuditInterceptor } from '../common/interceptors/audit.interceptor';
import { AuditAction, AuditEntity } from '../common/enums/audit-action.enum';

@ApiTags('green-carpet-tracking')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionGuard)
@UseInterceptors(AuditInterceptor)
@Controller('green-carpet')
export class GcTrackingController {
  constructor(private readonly service: GcTrackingService) {}

  // --- Giveaways ---

  @Post('giveaways')
  @RequirePermission(GreenCarpetPermission.MANAGE_TRACKING)
  @Audit({ action: AuditAction.CREATE, entity: AuditEntity.GC_GIVEAWAY, description: 'Created giveaway record' })
  async createGiveaway(@Body() dto: CreateGcGiveawayDto, @Req() req: any) {
    try {
      return await this.service.createGiveaway(dto, req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to create giveaway',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('giveaways')
  @RequirePermission(GreenCarpetPermission.VIEW_TRACKING)
  async findAllGiveaways(@Query() queryDto: GcQueryDto, @Req() req: any) {
    try {
      return await this.service.findAllGiveaways(queryDto, req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve giveaways',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('giveaways/by-order')
  @RequirePermission(GreenCarpetPermission.VIEW_TRACKING)
  async findGiveawaysByOrder(@Query('orderId') orderId: string) {
    try {
      return await this.service.findGiveawaysByOrder(orderId);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve giveaways for order',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('giveaways/:id')
  @RequirePermission(GreenCarpetPermission.VIEW_TRACKING)
  async findOneGiveaway(@Param('id') id: string) {
    try {
      return await this.service.findOneGiveaway(id);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve giveaway',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Patch('giveaways/:id')
  @RequirePermission(GreenCarpetPermission.MANAGE_TRACKING)
  @Audit({ action: AuditAction.UPDATE, entity: AuditEntity.GC_GIVEAWAY, description: 'Updated giveaway record' })
  async updateGiveaway(@Param('id') id: string, @Body() dto: UpdateGcGiveawayDto) {
    try {
      return await this.service.updateGiveaway(id, dto);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to update giveaway',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Delete('giveaways/:id')
  @RequirePermission(GreenCarpetPermission.MANAGE_TRACKING)
  @Audit({ action: AuditAction.DELETE, entity: AuditEntity.GC_GIVEAWAY, description: 'Deleted giveaway record' })
  async removeGiveaway(@Param('id') id: string) {
    try {
      return await this.service.removeGiveaway(id);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to delete giveaway',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  // --- Expenses ---

  @Post('expenses')
  @RequirePermission(GreenCarpetPermission.MANAGE_TRACKING)
  @Audit({ action: AuditAction.CREATE, entity: AuditEntity.GC_EXPENSE, description: 'Created expense record' })
  async createExpense(@Body() dto: CreateGcExpenseDto, @Req() req: any) {
    try {
      return await this.service.createExpense(dto, req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to create expense',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('expenses')
  @RequirePermission(GreenCarpetPermission.VIEW_TRACKING)
  async findAllExpenses(@Query() queryDto: GcQueryDto, @Req() req: any) {
    try {
      return await this.service.findAllExpenses(queryDto, req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve expenses',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('expenses/by-order')
  @RequirePermission(GreenCarpetPermission.VIEW_TRACKING)
  async findExpensesByOrder(@Query('orderId') orderId: string) {
    try {
      return await this.service.findExpensesByOrder(orderId);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve expenses for order',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('expenses/categories')
  @RequirePermission(GreenCarpetPermission.VIEW_TRACKING)
  async getExpenseCategories() {
    try {
      return await this.service.getExpenseCategories();
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve expense categories',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('expenses/:id')
  @RequirePermission(GreenCarpetPermission.VIEW_TRACKING)
  async findOneExpense(@Param('id') id: string) {
    try {
      return await this.service.findOneExpense(id);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve expense',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Patch('expenses/:id')
  @RequirePermission(GreenCarpetPermission.MANAGE_TRACKING)
  @Audit({ action: AuditAction.UPDATE, entity: AuditEntity.GC_EXPENSE, description: 'Updated expense record' })
  async updateExpense(@Param('id') id: string, @Body() dto: UpdateGcExpenseDto) {
    try {
      return await this.service.updateExpense(id, dto);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to update expense',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Delete('expenses/:id')
  @RequirePermission(GreenCarpetPermission.MANAGE_TRACKING)
  @Audit({ action: AuditAction.DELETE, entity: AuditEntity.GC_EXPENSE, description: 'Deleted expense record' })
  async removeExpense(@Param('id') id: string) {
    try {
      return await this.service.removeExpense(id);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to delete expense',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}

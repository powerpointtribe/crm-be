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
import { SoTrackingService } from './so-tracking.service';
import { CreateSoGiveawayDto } from './dto/create-so-giveaway.dto';
import { UpdateSoGiveawayDto } from './dto/update-so-giveaway.dto';
import { CreateSoExpenseDto } from './dto/create-so-expense.dto';
import { UpdateSoExpenseDto } from './dto/update-so-expense.dto';
import { SoQueryDto } from './dto/so-query.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../roles/guards/permission.guard';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { SundayOrdersPermission } from './permissions';
import { Audit } from '../common/decorators/audit.decorator';
import { AuditInterceptor } from '../common/interceptors/audit.interceptor';
import { AuditAction, AuditEntity } from '../common/enums/audit-action.enum';

@ApiTags('sunday-orders-tracking')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionGuard)
@UseInterceptors(AuditInterceptor)
@Controller('sunday-orders')
export class SoTrackingController {
  constructor(private readonly service: SoTrackingService) {}

  // --- Giveaways ---

  @Post('giveaways')
  @RequirePermission(SundayOrdersPermission.MANAGE_TRACKING)
  @Audit({ action: AuditAction.CREATE, entity: AuditEntity.SO_GIVEAWAY, description: 'Created giveaway record' })
  async createGiveaway(@Body() dto: CreateSoGiveawayDto, @Req() req: any) {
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
  @RequirePermission(SundayOrdersPermission.VIEW_TRACKING)
  async findAllGiveaways(@Query() queryDto: SoQueryDto, @Req() req: any) {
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
  @RequirePermission(SundayOrdersPermission.VIEW_TRACKING)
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
  @RequirePermission(SundayOrdersPermission.VIEW_TRACKING)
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
  @RequirePermission(SundayOrdersPermission.MANAGE_TRACKING)
  @Audit({ action: AuditAction.UPDATE, entity: AuditEntity.SO_GIVEAWAY, description: 'Updated giveaway record' })
  async updateGiveaway(@Param('id') id: string, @Body() dto: UpdateSoGiveawayDto) {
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
  @RequirePermission(SundayOrdersPermission.MANAGE_TRACKING)
  @Audit({ action: AuditAction.DELETE, entity: AuditEntity.SO_GIVEAWAY, description: 'Deleted giveaway record' })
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
  @RequirePermission(SundayOrdersPermission.MANAGE_TRACKING)
  @Audit({ action: AuditAction.CREATE, entity: AuditEntity.SO_EXPENSE, description: 'Created expense record' })
  async createExpense(@Body() dto: CreateSoExpenseDto, @Req() req: any) {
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
  @RequirePermission(SundayOrdersPermission.VIEW_TRACKING)
  async findAllExpenses(@Query() queryDto: SoQueryDto, @Req() req: any) {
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
  @RequirePermission(SundayOrdersPermission.VIEW_TRACKING)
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
  @RequirePermission(SundayOrdersPermission.VIEW_TRACKING)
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
  @RequirePermission(SundayOrdersPermission.VIEW_TRACKING)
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
  @RequirePermission(SundayOrdersPermission.MANAGE_TRACKING)
  @Audit({ action: AuditAction.UPDATE, entity: AuditEntity.SO_EXPENSE, description: 'Updated expense record' })
  async updateExpense(@Param('id') id: string, @Body() dto: UpdateSoExpenseDto) {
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
  @RequirePermission(SundayOrdersPermission.MANAGE_TRACKING)
  @Audit({ action: AuditAction.DELETE, entity: AuditEntity.SO_EXPENSE, description: 'Deleted expense record' })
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

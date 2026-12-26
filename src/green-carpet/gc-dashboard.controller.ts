import {
  Controller,
  Get,
  UseGuards,
  Req,
  UseInterceptors,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { GcDashboardService } from './gc-dashboard.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../roles/guards/permission.guard';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { GreenCarpetPermission } from './permissions';
import { AuditInterceptor } from '../common/interceptors/audit.interceptor';

@ApiTags('green-carpet-dashboard')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionGuard)
@UseInterceptors(AuditInterceptor)
@Controller('green-carpet/dashboard')
export class GcDashboardController {
  constructor(private readonly service: GcDashboardService) {}

  @Get('stats')
  @RequirePermission(GreenCarpetPermission.VIEW_DASHBOARD)
  async getStats(@Req() req: any) {
    try {
      return await this.service.getStats(req.user);
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to retrieve dashboard stats',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}

import {
  Controller,
  Get,
  Post,
  Patch,
  Query,
  Param,
  Body,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../roles/guards/permission.guard';
import {
  RequireAnyPermission,
  RequirePermission,
} from '../roles/decorators/require-permission.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { WorkforceRatingService } from './workforce-rating.service';
import { MyGroupPermission, WorkforceRatingPermission } from './permissions';
import {
  CreateWorkforceRatingDto,
  BulkRateDto,
} from './dto/create-workforce-rating.dto';

@Controller('workforce-rating')
@UseGuards(JwtAuthGuard, PermissionGuard)
export class WorkforceRatingController {
  constructor(private readonly service: WorkforceRatingService) {}

  @Get('my-groups')
  @RequireAnyPermission(MyGroupPermission.VIEW, WorkforceRatingPermission.VIEW)
  async getMyGroups(@CurrentUser() user: any) {
    const data = await this.service.getMyGroups(user._id);
    return { data };
  }

  @Get('group/:groupId/members')
  @RequireAnyPermission(MyGroupPermission.VIEW, WorkforceRatingPermission.VIEW)
  async getGroupMembers(
    @CurrentUser() user: any,
    @Param('groupId') groupId: string,
    @Query('month') month: string,
    @Query('year') year: string,
  ) {
    const m = month ? parseInt(month, 10) : new Date().getMonth() + 1;
    const y = year ? parseInt(year, 10) : new Date().getFullYear();
    const data = await this.service.getGroupMembers(user._id, groupId, m, y);
    return { data };
  }

  @Post('rate')
  @RequirePermission(WorkforceRatingPermission.RATE)
  async rateMember(
    @CurrentUser() user: any,
    @Body() dto: CreateWorkforceRatingDto,
  ) {
    const data = await this.service.rateMemeber(user._id, dto);
    return { data };
  }

  @Post('bulk-rate')
  @RequirePermission(WorkforceRatingPermission.RATE)
  async bulkRate(@CurrentUser() user: any, @Body() dto: BulkRateDto) {
    const data = await this.service.bulkRate(user._id, dto);
    return { data };
  }

  @Get('group/:groupId/history')
  @RequirePermission(WorkforceRatingPermission.VIEW)
  async getGroupHistory(
    @CurrentUser() user: any,
    @Param('groupId') groupId: string,
    @Query('months') months?: string,
  ) {
    const m = months ? parseInt(months, 10) : 6;
    const data = await this.service.getGroupRatingHistory(user._id, groupId, m);
    return { data };
  }

  @Get('admin/overview')
  @RequirePermission(WorkforceRatingPermission.VIEW_ALL)
  async getAdminOverview(@Query('branch') branch?: string) {
    const data = await this.service.getAdminOverview(branch);
    return { data };
  }

  @Get('member/:memberId/history')
  @RequirePermission(WorkforceRatingPermission.VIEW_ALL)
  async getMemberHistory(
    @Param('memberId') memberId: string,
    @Query('groupId') groupId?: string,
  ) {
    const data = await this.service.getMemberRatingHistory(memberId, groupId);
    return { data };
  }
}

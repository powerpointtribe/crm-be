import {
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../roles/guards/permission.guard';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { GisService } from './gis.service';
import { GisPermission } from './permissions';
import { QueryGisDashboardDto } from './dto/query-gis.dto';

@ApiTags('Growth Intelligence System')
@ApiBearerAuth()
@Controller('gis')
@UseGuards(JwtAuthGuard, PermissionGuard)
export class GisController {
  constructor(private readonly gisService: GisService) {}

  private async getUserScope(user: any): Promise<{ type: 'global' | 'district' | 'unit' | 'ministry'; id?: string }> {
    const slug = user.role?.slug;
    if (slug === 'district-pastor' && user.district) {
      return { type: 'district', id: (user.district._id || user.district).toString() };
    }
    if ((slug === 'gia-lead' || slug === 'hobz-lead') && user.unit) {
      return { type: 'unit', id: (user.unit._id || user.unit).toString() };
    }
    if (slug === 'ministry-director') {
      const ministry = await this.gisService.findMinistryByDirector(user._id.toString());
      if (ministry) return { type: 'ministry', id: ministry._id.toString() };
    }
    return { type: 'global' };
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'GIS dashboard scoped to the viewer\'s role' })
  @RequirePermission(GisPermission.VIEW_DASHBOARD)
  async getDashboard(
    @CurrentUser() user: any,
    @Query() query: QueryGisDashboardDto,
  ) {
    const branch = query.branch || undefined;
    const startDate = query.startDate ? new Date(query.startDate) : undefined;
    const endDate = query.endDate ? new Date(query.endDate) : undefined;
    const scope = await this.getUserScope(user);

    const data = await this.gisService.getDashboard(branch, startDate, endDate, scope);
    return { data };
  }

  @Get('district/:id')
  @ApiOperation({ summary: 'District-level metrics' })
  @RequirePermission(GisPermission.VIEW_DISTRICT)
  async getDistrictView(@CurrentUser() user: any, @Param('id') id: string) {
    const scope = await this.getUserScope(user);
    if (scope.type === 'district' && scope.id !== id) {
      throw new ForbiddenException('You can only view your own district');
    }
    if (scope.type === 'unit') {
      throw new ForbiddenException('Unit leaders cannot access district views');
    }
    const data = await this.gisService.getDistrictView(id);
    return { data };
  }

  @Get('directorate/:id')
  @ApiOperation({ summary: 'Directorate-level metrics (aggregated districts)' })
  @RequirePermission(GisPermission.VIEW_DIRECTORATE)
  async getDirectorateView(@CurrentUser() user: any, @Param('id') id: string) {
    const scope = await this.getUserScope(user);
    if (scope.type === 'district' || scope.type === 'unit') {
      throw new ForbiddenException('Only ministry directors and above can view directorate data');
    }
    const data = await this.gisService.getDirectorateView(id);
    return { data };
  }

  @Get('unit/:id')
  @ApiOperation({ summary: 'Unit-level metrics' })
  @RequirePermission(GisPermission.VIEW_UNIT)
  async getUnitView(@CurrentUser() user: any, @Param('id') id: string) {
    const scope = await this.getUserScope(user);
    if (scope.type === 'unit' && scope.id !== id) {
      throw new ForbiddenException('You can only view your own unit');
    }
    const data = await this.gisService.getUnitView(id);
    return { data };
  }

  @Get('member/:id/journey')
  @ApiOperation({ summary: 'Individual member funnel position and journey' })
  @RequirePermission(GisPermission.VIEW_MEMBER_JOURNEY)
  async getMemberJourney(@CurrentUser() user: any, @Param('id') id: string) {
    const scope = await this.getUserScope(user);
    if (scope.type !== 'global') {
      await this.gisService.verifyMemberInScope(id, scope);
    }
    const data = await this.gisService.getMemberJourney(id);
    return { data };
  }
}

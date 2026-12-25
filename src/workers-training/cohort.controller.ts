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
  Request,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../roles/guards/permission.guard';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { UserPermissionsService } from '../roles/services/user-permissions.service';
import { CohortService } from './cohort.service';
import { CreateCohortDto, UpdateCohortDto } from './dto/create-cohort.dto';
import { CohortQueryDto } from './dto/cohort-query.dto';
import { CohortStatus } from '../common/enums/workers-training.enum';
import { WorkersTrainingPermission } from './permissions';

@ApiTags('Workers Training — Cohorts')
@Controller('workers-training/cohorts')
@UseGuards(JwtAuthGuard, PermissionGuard)
@ApiBearerAuth()
export class CohortController {
  constructor(
    private readonly cohortService: CohortService,
    private readonly userPermissionsService: UserPermissionsService,
  ) {}

  private async getBranchScope(user: any): Promise<string | undefined> {
    const roleId = user.role?._id || user.role;
    const { permissions } = await this.userPermissionsService.getUserPermissions(roleId);
    if (permissions.includes('branches:view-all')) return undefined;
    return (user.branch?._id || user.branch)?.toString();
  }

  @Post()
  @RequirePermission(WorkersTrainingPermission.CREATE_COHORT)
  @ApiOperation({ summary: 'Create a new cohort' })
  create(@Body() dto: CreateCohortDto, @Request() req) {
    return this.cohortService.create(dto, req.user);
  }

  @Get()
  @RequirePermission(WorkersTrainingPermission.VIEW_COHORTS)
  @ApiOperation({ summary: 'List cohorts with filtering and pagination' })
  findAll(@Query() query: CohortQueryDto) {
    return this.cohortService.findAll(query);
  }

  @Get('open')
  @Public()
  @ApiOperation({ summary: 'List cohorts open for registration (public)' })
  getOpenCohorts() {
    return this.cohortService.getOpenCohorts();
  }

  @Get('statistics')
  @RequirePermission(WorkersTrainingPermission.VIEW_COHORT_STATS)
  @ApiOperation({ summary: 'Overall cohort statistics' })
  async getStatistics(@Request() req) {
    const branchId = await this.getBranchScope(req.user);
    return this.cohortService.getStatistics(branchId);
  }

  @Get(':id')
  @RequirePermission(WorkersTrainingPermission.VIEW_COHORT_DETAILS)
  @ApiOperation({ summary: 'Get cohort by ID' })
  findOne(@Param('id') id: string) {
    return this.cohortService.findOne(id);
  }

  @Get(':id/overview')
  @RequirePermission(WorkersTrainingPermission.VIEW_COHORT_DETAILS)
  @ApiOperation({ summary: 'Cohort overview with trainee breakdown' })
  getOverview(@Param('id') id: string) {
    return this.cohortService.getOverview(id);
  }

  @Patch(':id')
  @RequirePermission(WorkersTrainingPermission.UPDATE_COHORT)
  @ApiOperation({ summary: 'Update a cohort' })
  update(@Param('id') id: string, @Body() dto: UpdateCohortDto, @Request() req) {
    return this.cohortService.update(id, dto, req.user);
  }

  @Patch(':id/status')
  @RequirePermission(WorkersTrainingPermission.UPDATE_COHORT_STATUS)
  @ApiOperation({ summary: 'Update cohort status' })
  updateStatus(@Param('id') id: string, @Body('status') status: CohortStatus, @Request() req) {
    return this.cohortService.updateStatus(id, status, req.user);
  }

  @Delete(':id')
  @RequirePermission(WorkersTrainingPermission.DELETE_COHORT)
  @ApiOperation({ summary: 'Soft-delete a cohort' })
  remove(@Param('id') id: string, @Request() req) {
    return this.cohortService.remove(id, req.user);
  }
}

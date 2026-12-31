import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators/public.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Campus } from '../common/decorators/campus.decorator';
import { idOf } from '../common/utils/object-id.util';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { PermissionGuard } from '../roles/guards/permission.guard';
import { CampusScope, CohortService } from './cohort.service';
import {
  CreateCohortDto,
  ListCohortsDto,
  MarkAttendanceDto,
  OpenCohortsDto,
  SessionDto,
  SetCohortStatusDto,
  UpdateCohortDto,
} from './dto/workers-training.dto';
import { WorkersTrainingPermission as P } from './permissions';

/** The caller's own campus, and whether they may work in any other. */
export function scopeOf(req: any): CampusScope {
  return {
    own: idOf(req.user?.branch),
    all: (req.userPermissions || []).includes('branches:view-all'),
  };
}

@ApiTags('Workers Training — Cohorts')
@Controller('workers-training/cohorts')
@UseGuards(JwtAuthGuard, PermissionGuard)
@ApiBearerAuth()
export class CohortController {
  constructor(private readonly cohorts: CohortService) {}

  @Get('open')
  @Public()
  @ApiOperation({ summary: 'Cohorts people can sign up for now (no sign-in)' })
  getOpenCohorts(@Query() query: OpenCohortsDto) {
    return this.cohorts.getOpenCohorts(query.campus);
  }

  @Get('summary')
  @RequirePermission(P.VIEW_COHORTS)
  @ApiOperation({ summary: 'Training totals for a campus' })
  async summary(@Campus() campus: string) {
    return { data: await this.cohorts.summary(campus) };
  }

  @Get()
  @RequirePermission(P.VIEW_COHORTS)
  list(@Campus() campus: string, @Query() query: ListCohortsDto) {
    return this.cohorts.list(campus, query);
  }

  @Post()
  @RequirePermission(P.CREATE_COHORT)
  async create(@Campus() campus: string, @Body() dto: CreateCohortDto, @Req() req: any) {
    return { data: await this.cohorts.create(campus, dto, req.user) };
  }

  @Get(':id')
  @RequirePermission(P.VIEW_COHORT_DETAILS)
  async get(@Param('id') id: string, @Req() req: any) {
    return { data: await this.cohorts.get(id, scopeOf(req)) };
  }

  @Patch(':id')
  @RequirePermission(P.UPDATE_COHORT)
  async update(@Param('id') id: string, @Body() dto: UpdateCohortDto, @Req() req: any) {
    return { data: await this.cohorts.update(id, dto, scopeOf(req), req.user) };
  }

  @Patch(':id/status')
  @RequirePermission(P.UPDATE_COHORT_STATUS)
  @ApiOperation({ summary: 'Move a cohort to its next stage' })
  async setStatus(@Param('id') id: string, @Body() dto: SetCohortStatusDto, @Req() req: any) {
    return { data: await this.cohorts.setStatus(id, dto.status, scopeOf(req), req.user) };
  }

  @Delete(':id')
  @RequirePermission(P.DELETE_COHORT)
  @ApiOperation({ summary: 'Delete a cohort nobody enrolled in, otherwise archive it' })
  async remove(@Param('id') id: string, @Req() req: any) {
    return { data: await this.cohorts.remove(id, scopeOf(req), req.user) };
  }

  // ─── Classes and the register ─────────────────────────────

  @Post(':id/sessions')
  @RequirePermission(P.UPDATE_COHORT)
  async addSession(@Param('id') id: string, @Body() dto: SessionDto, @Req() req: any) {
    return { data: await this.cohorts.addSession(id, dto, scopeOf(req), req.user) };
  }

  @Patch(':id/sessions/:sessionId')
  @RequirePermission(P.UPDATE_COHORT)
  async updateSession(
    @Param('id') id: string,
    @Param('sessionId') sessionId: string,
    @Body() dto: SessionDto,
    @Req() req: any,
  ) {
    return { data: await this.cohorts.updateSession(id, sessionId, dto, scopeOf(req), req.user) };
  }

  @Delete(':id/sessions/:sessionId')
  @RequirePermission(P.UPDATE_COHORT)
  async removeSession(@Param('id') id: string, @Param('sessionId') sessionId: string, @Req() req: any) {
    return { data: await this.cohorts.removeSession(id, sessionId, scopeOf(req), req.user) };
  }

  @Get(':id/sessions/:sessionId/register')
  @RequirePermission(P.VIEW_COHORT_TRAINEES)
  @ApiOperation({ summary: 'Everyone in the cohort, with who was at this class' })
  async register(@Param('id') id: string, @Param('sessionId') sessionId: string, @Req() req: any) {
    return { data: await this.cohorts.register(id, sessionId, scopeOf(req)) };
  }

  @Put(':id/sessions/:sessionId/attendance')
  @RequirePermission(P.RECORD_ATTENDANCE)
  @ApiOperation({ summary: 'Save the register of one class: present or absent' })
  async markAttendance(
    @Param('id') id: string,
    @Param('sessionId') sessionId: string,
    @Body() dto: MarkAttendanceDto,
    @Req() req: any,
  ) {
    return { data: await this.cohorts.markAttendance(id, sessionId, dto, scopeOf(req), req.user) };
  }

  @Post(':id/complete')
  @RequirePermission(P.UPDATE_TRAINEE_STATUS)
  @ApiOperation({ summary: 'Complete everyone who attended enough classes' })
  async complete(@Param('id') id: string, @Req() req: any) {
    return { data: await this.cohorts.completeQualified(id, scopeOf(req), req.user) };
  }
}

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
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiResponse } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../roles/guards/permission.guard';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { UserPermissionsService } from '../roles/services/user-permissions.service';
import { WorkerTraineeService } from './worker-trainee.service';
import {
  CreateWorkerTraineeDto,
  BulkEnrollDto,
  UpdateWorkerTraineeDto,
} from './dto/create-worker-trainee.dto';
import { PublicEnrollmentDto, SinglePublicEnrollmentDto } from './dto/public-enrollment.dto';
import { TraineeQueryDto } from './dto/trainee-query.dto';
import {
  AttendanceStatus,
  TrainingOutcome,
} from '../common/enums/workers-training.enum';
import { WorkersTrainingPermission } from './permissions';
import { isObjectIdString } from '../common/utils/object-id.util';
import { BadRequestException } from '@nestjs/common';

@ApiTags('Workers Training — Trainees')
@Controller('workers-training/trainees')
@UseGuards(JwtAuthGuard, PermissionGuard)
@ApiBearerAuth()
export class WorkerTraineeController {
  constructor(
    private readonly traineeService: WorkerTraineeService,
    private readonly userPermissionsService: UserPermissionsService,
  ) {}

  private async getBranchScope(user: any): Promise<string | undefined> {
    const roleId = user.role?._id || user.role;
    const { permissions } = await this.userPermissionsService.getUserPermissions(roleId);
    if (permissions.includes('branches:view-all')) return undefined;
    return (user.branch?._id || user.branch)?.toString();
  }

  // ── Enrollment ────────────────────────────────────────────

  @Post('enroll')
  @RequirePermission(WorkersTrainingPermission.CREATE_TRAINEE)
  @ApiOperation({ summary: 'Enroll a member in a cohort' })
  enroll(@Body() dto: CreateWorkerTraineeDto, @Request() req) {
    return this.traineeService.enroll(dto, req.user);
  }

  @Post('bulk-enroll')
  @RequirePermission(WorkersTrainingPermission.CREATE_TRAINEE)
  @ApiOperation({ summary: 'Bulk-enroll multiple members in a cohort' })
  bulkEnroll(@Body() dto: BulkEnrollDto, @Request() req) {
    return this.traineeService.bulkEnroll(dto, req.user);
  }

  @Post('public-enrollment')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Public batch enrollment form (no authentication required)',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'Enrollment request submitted successfully',
  })
  @ApiResponse({ status: HttpStatus.BAD_REQUEST, description: 'Invalid body' })
  async publicEnrollment(@Body() enrollmentData: PublicEnrollmentDto) {
    return this.traineeService.bulkEnrollFromForm(enrollmentData);
  }

  @Post('public-enroll')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Public single-person enrollment (gated by cohort registration window)' })
  publicEnroll(@Body() dto: SinglePublicEnrollmentDto) {
    return this.traineeService.publicEnroll(dto);
  }

  // ── Read ──────────────────────────────────────────────────

  @Get()
  @RequirePermission(WorkersTrainingPermission.VIEW_TRAINEES)
  @ApiOperation({ summary: 'List trainees with search and filters' })
  findAll(@Query() query: TraineeQueryDto) {
    return this.traineeService.findAll(query);
  }

  @Get('statistics')
  @RequirePermission(WorkersTrainingPermission.VIEW_TRAINEE_STATS)
  @ApiOperation({ summary: 'Trainee statistics' })
  async getStatistics(@Query('cohortId') cohortId?: string, @Request() req?) {
    const branchId = await this.getBranchScope(req.user);
    return this.traineeService.getStatistics(cohortId, branchId);
  }

  @Get('cohort/:cohortId')
  @RequirePermission(WorkersTrainingPermission.VIEW_COHORT_TRAINEES)
  @ApiOperation({ summary: 'List trainees in a specific cohort' })
  findByCohort(@Param('cohortId') cohortId: string, @Query() query: TraineeQueryDto) {
    return this.traineeService.findAll({ ...query, cohort: cohortId });
  }

  @Get('member/:memberId')
  @RequirePermission(WorkersTrainingPermission.VIEW_MEMBER_TRAINING)
  @ApiOperation({ summary: 'Training history for a member' })
  findByMember(@Param('memberId') memberId: string) {
    return this.traineeService.findByMember(memberId);
  }

  @Get(':id')
  @RequirePermission(WorkersTrainingPermission.VIEW_TRAINEE_DETAILS)
  @ApiOperation({ summary: 'Get trainee details' })
  findOne(@Param('id') id: string) {
    return this.traineeService.findOne(id);
  }

  // ── Update ────────────────────────────────────────────────

  @Patch(':id')
  @RequirePermission(WorkersTrainingPermission.UPDATE_TRAINEE)
  @ApiOperation({ summary: 'Update trainee (status, mentor, notes, tags)' })
  update(@Param('id') id: string, @Body() dto: UpdateWorkerTraineeDto, @Request() req) {
    return this.traineeService.update(id, dto, req.user);
  }

  @Patch(':id/assign-unit')
  @RequirePermission(WorkersTrainingPermission.ASSIGN_TRAINEE_TO_UNIT)
  @ApiOperation({ summary: 'Post-training unit placement' })
  assignToUnit(
    @Param('id') id: string,
    @Body() body: { unitId: string; outcome: TrainingOutcome },
    @Request() req,
  ) {
    if (!isObjectIdString(body?.unitId)) throw new BadRequestException('unitId must be a unit id');
    return this.traineeService.assignToUnit(id, body.unitId, body.outcome, req.user);
  }

  // ── Attendance & Grading ──────────────────────────────────

  @Post(':id/attendance')
  @RequirePermission(WorkersTrainingPermission.RECORD_ATTENDANCE)
  @ApiOperation({ summary: 'Record session attendance' })
  recordAttendance(
    @Param('id') id: string,
    @Body() data: { sessionId: string; sessionDate: Date; status: AttendanceStatus; checkinTime?: Date; checkoutTime?: Date; notes?: string },
    @Request() req,
  ) {
    return this.traineeService.recordAttendance(id, data, req.user);
  }

  @Post(':id/grade')
  @RequirePermission(WorkersTrainingPermission.GRADE_ASSIGNMENT)
  @ApiOperation({ summary: 'Grade an assignment' })
  gradeAssignment(
    @Param('id') id: string,
    @Body() data: { assignmentId: string; title: string; score: number; maxScore: number; grade?: string; feedback?: string },
    @Request() req,
  ) {
    return this.traineeService.gradeAssignment(id, data, req.user);
  }

  // ── Delete ────────────────────────────────────────────────

  @Delete(':id')
  @RequirePermission(WorkersTrainingPermission.DELETE_TRAINEE)
  @ApiOperation({ summary: 'Remove trainee from cohort' })
  remove(@Param('id') id: string, @Request() req) {
    return this.traineeService.remove(id, req.user);
  }
}

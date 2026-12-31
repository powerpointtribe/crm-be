import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/decorators/public.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Campus } from '../common/decorators/campus.decorator';
import { RequirePermission } from '../roles/decorators/require-permission.decorator';
import { PermissionGuard } from '../roles/guards/permission.guard';
import { scopeOf } from './cohort.controller';
import { PublicEnrollmentDto } from './dto/public-enrollment.dto';
import {
  EnrolDto,
  LinkMemberDto,
  ListTraineesDto,
  PlaceDto,
  UpdateTraineeDto,
} from './dto/workers-training.dto';
import { WorkersTrainingPermission as P } from './permissions';
import { WorkerTraineeService } from './worker-trainee.service';

@ApiTags('Workers Training — Trainees')
@Controller('workers-training/trainees')
@UseGuards(JwtAuthGuard, PermissionGuard)
@ApiBearerAuth()
export class WorkerTraineeController {
  constructor(private readonly traineeService: WorkerTraineeService) {}

  @Post('enroll')
  @RequirePermission(P.CREATE_TRAINEE)
  @ApiOperation({ summary: 'Enrol one or more members in a cohort' })
  async enrol(@Body() dto: EnrolDto, @Req() req: any) {
    return { data: await this.traineeService.enrol(dto, scopeOf(req), req.user) };
  }

  @Post('public-enrollment')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Public sign-up form (no authentication required)' })
  @ApiResponse({ status: HttpStatus.CREATED, description: 'Enrolment saved' })
  async publicEnrollment(@Body() enrollmentData: PublicEnrollmentDto) {
    return this.traineeService.bulkEnrollFromForm(enrollmentData);
  }

  @Get()
  @RequirePermission(P.VIEW_TRAINEES)
  list(@Campus() campus: string, @Query() query: ListTraineesDto) {
    return this.traineeService.list(campus, query);
  }

  @Get('member/:memberId')
  @RequirePermission(P.VIEW_MEMBER_TRAINING)
  async byMember(@Param('memberId') memberId: string, @Req() req: any) {
    return { data: await this.traineeService.byMember(memberId, scopeOf(req)) };
  }

  @Get(':id')
  @RequirePermission(P.VIEW_TRAINEE_DETAILS)
  async get(@Param('id') id: string, @Req() req: any) {
    return { data: await this.traineeService.get(id, scopeOf(req)) };
  }

  @Patch(':id')
  @RequirePermission(P.UPDATE_TRAINEE)
  async update(@Param('id') id: string, @Body() dto: UpdateTraineeDto, @Req() req: any) {
    return { data: await this.traineeService.update(id, dto, scopeOf(req), req.user) };
  }

  @Patch(':id/link')
  @RequirePermission(P.UPDATE_TRAINEE)
  @ApiOperation({ summary: 'Tie a public applicant to their member record' })
  async link(@Param('id') id: string, @Body() dto: LinkMemberDto, @Req() req: any) {
    return { data: await this.traineeService.link(id, dto.member, scopeOf(req), req.user) };
  }

  @Patch(':id/assign-unit')
  @RequirePermission(P.ASSIGN_TRAINEE_TO_UNIT)
  @ApiOperation({ summary: 'Place someone who completed the training in a unit' })
  async place(@Param('id') id: string, @Body() dto: PlaceDto, @Req() req: any) {
    return { data: await this.traineeService.place(id, dto.unitId, scopeOf(req), req.user) };
  }

  @Delete(':id')
  @RequirePermission(P.DELETE_TRAINEE)
  async remove(@Param('id') id: string, @Req() req: any) {
    return { data: await this.traineeService.remove(id, scopeOf(req), req.user) };
  }
}

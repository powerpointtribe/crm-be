import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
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
import { Campus } from '../common/decorators/campus.decorator';
import { ServiceAttendanceService } from './service-attendance.service';
import { CreateAttendanceDto } from './dto/create-attendance.dto';
import { BulkCheckInDto } from './dto/bulk-check-in.dto';
import { QrCheckInDto } from './dto/qr-check-in.dto';
import { GroupMeetingAttendanceDto } from './dto/group-meeting-attendance.dto';
import { QueryAttendanceDto } from './dto/query-attendance.dto';
import { ServiceAttendancePermission } from './permissions';

@ApiTags('Service Attendance')
@ApiBearerAuth()
@Controller('service-attendance')
@UseGuards(JwtAuthGuard, PermissionGuard)
export class ServiceAttendanceController {
  constructor(private readonly attendanceService: ServiceAttendanceService) {}

  @Post('public/verify-leader')
  @ApiOperation({ summary: 'Verify leader credentials and return their groups' })
  @RequirePermission(ServiceAttendancePermission.VIEW)
  async publicVerifyLeader(
    @Body() body: { email: string; password: string },
  ) {
    const data = await this.attendanceService.publicVerifyLeader(
      body.email,
      body.password,
    );
    return { data };
  }

  @Post('public/verify-leader-email')
  @ApiOperation({ summary: 'Verify leader by email, return groups + active meeting windows' })
  @RequirePermission(ServiceAttendancePermission.VIEW)
  async publicVerifyLeaderByEmail(
    @Body() body: { email: string },
  ) {
    const data = await this.attendanceService.publicVerifyLeaderByEmail(body.email);
    return { data };
  }

  @Post('public/group-meeting')
  @ApiOperation({ summary: 'Submit group meeting attendance (leader email required)' })
  @RequirePermission(ServiceAttendancePermission.RECORD)
  async publicGroupMeeting(
    @Body() body: { email: string; password: string; groupId: string; meetingDate: string; presentMemberIds: string[]; notes?: string },
  ) {
    const verified = await this.attendanceService.publicVerifyLeader(
      body.email,
      body.password,
    );
    const leaderGroups = verified.groups.map((g: any) => g._id.toString());
    if (!leaderGroups.includes(body.groupId)) {
      throw new ForbiddenException('You do not lead this group');
    }
    const result = await this.attendanceService.recordGroupMeeting(
      {
        groupId: body.groupId,
        meetingDate: new Date(body.meetingDate),
        presentMemberIds: body.presentMemberIds,
        notes: body.notes,
      },
      verified.leader._id.toString(),
    );
    return { data: result };
  }

  @Post('public/scheduled-attendance')
  @ApiOperation({ summary: 'Submit attendance for a scheduled meeting' })
  @RequirePermission(ServiceAttendancePermission.RECORD)
  async publicScheduledAttendance(
    @Body() body: { email: string; scheduleId: string; groupId: string; presentMemberIds: string[]; notes?: string },
  ) {
    const result = await this.attendanceService.publicRecordScheduledAttendance(body);
    return { data: result };
  }

  @Get('my-groups')
  @ApiOperation({ summary: 'Get groups the current user leads (district pastor / unit head)' })
  @RequirePermission(ServiceAttendancePermission.VIEW)
  async getMyGroups(@CurrentUser() user: any) {
    const data = await this.attendanceService.getMyGroups(user._id.toString());
    return { data };
  }

  @Get('my-schedules')
  @ApiOperation({ summary: 'Get schedules for groups the current user leads' })
  @RequirePermission(ServiceAttendancePermission.VIEW)
  async getMySchedules(@CurrentUser() user: any) {
    const data = await this.attendanceService.getLeaderSchedules(user._id.toString());
    return { data };
  }

  @Post('schedules/propose')
  @ApiOperation({ summary: 'Leader proposes a new meeting schedule (pending admin approval)' })
  @RequirePermission(ServiceAttendancePermission.RECORD)
  async proposeSchedule(
    @Body() body: { groupId: string; name: string; dayOfWeek: string; time: string; frequency: string; attendanceWindowHours?: number },
    @CurrentUser() user: any,
  ) {
    const data = await this.attendanceService.proposeSchedule(user._id.toString(), body);
    return { data };
  }

  @Patch('schedules/:id/leader-update')
  @ApiOperation({ summary: 'Leader updates their proposed/approved schedule (time change triggers re-approval)' })
  @RequirePermission(ServiceAttendancePermission.RECORD)
  async leaderUpdateSchedule(
    @Param('id') id: string,
    @Body() body: { name?: string; dayOfWeek?: string; time?: string; frequency?: string; attendanceWindowHours?: number },
    @CurrentUser() user: any,
  ) {
    const data = await this.attendanceService.updateProposedSchedule(id, user._id.toString(), body);
    return { data };
  }

  @Post('qr-check-in')
  @ApiOperation({ summary: 'Self-check-in via QR code' })
  @RequirePermission(ServiceAttendancePermission.RECORD)
  async qrCheckIn(@Body() dto: QrCheckInDto) {
    const result = await this.attendanceService.selfCheckIn(
      dto.identifier,
      dto.serviceDate,
      dto.serviceType,
      dto.branch,
      dto.notes,
      dto.serviceTitle,
    );
    return { data: result };
  }

  @Post()
  @ApiOperation({ summary: 'Record individual attendance' })
  @RequirePermission(ServiceAttendancePermission.RECORD)
  async checkIn(
    @Body() dto: CreateAttendanceDto,
    @CurrentUser() user: any,
    @Campus() campus: string,
  ) {
    const record = await this.attendanceService.checkIn(
      dto,
      user.sub,
      campus,
    );
    return { data: record };
  }

  @Post('bulk')
  @ApiOperation({ summary: 'Bulk check-in multiple members' })
  @RequirePermission(ServiceAttendancePermission.BULK_RECORD)
  async bulkCheckIn(
    @Body() dto: BulkCheckInDto,
    @CurrentUser() user: any,
    @Campus() campus: string,
  ) {
    const result = await this.attendanceService.bulkCheckIn(
      dto,
      user.sub,
      campus,
    );
    return { data: result };
  }

  @Post('group-meeting')
  @ApiOperation({ summary: 'Record attendance for a district/unit meeting' })
  @RequirePermission(ServiceAttendancePermission.RECORD)
  async recordGroupMeeting(
    @Body() dto: GroupMeetingAttendanceDto,
    @CurrentUser() user: any,
  ) {
    const group = await this.attendanceService.verifyGroupLeadership(dto.groupId, user._id?.toString() ?? user.sub);
    const result = await this.attendanceService.recordGroupMeeting(dto, user.sub, group);
    return { data: result };
  }

  @Get('group-meeting/overview')
  @ApiOperation({ summary: 'Overview of meeting attendance across all districts/units' })
  @RequirePermission(ServiceAttendancePermission.VIEW)
  async getGroupMeetingOverview(
    @CurrentUser() user: any,
    @Campus() campus: string,
    @Query('branch') branch?: string,
  ) {
    const data = await this.attendanceService.getGroupMeetingOverview(
      campus,
    );
    return { data };
  }

  @Get('group-meeting/:groupId/history')
  @ApiOperation({ summary: 'Get meeting attendance history for a group' })
  @RequirePermission(ServiceAttendancePermission.VIEW)
  async getGroupMeetingHistory(
    @Param('groupId') groupId: string,
    @Query('limit') limit?: string,
  ) {
    const data = await this.attendanceService.getGroupMeetingHistory(
      groupId,
      limit ? parseInt(limit, 10) : 10,
    );
    return { data };
  }

  @Get('group/:groupId/applicable-schedules')
  @ApiOperation({ summary: 'Get all service schedules that apply to a group (global + branch + group-specific)' })
  @RequirePermission(ServiceAttendancePermission.VIEW)
  async getApplicableSchedules(@Param('groupId') groupId: string) {
    const data = await this.attendanceService.getApplicableSchedulesForGroup(groupId);
    return { data };
  }

  @Get('sessions')
  @ApiOperation({ summary: 'List distinct service sessions with attendance counts' })
  @RequirePermission(ServiceAttendancePermission.VIEW)
  async getServiceSessions(
    @CurrentUser() user: any,
    @Campus() campus: string,
    @Query('branch') branch?: string,
    @Query('limit') limit?: string,
    @Query('page') page?: string,
  ) {
    return this.attendanceService.getServiceSessions(
      campus,
      limit ? parseInt(limit, 10) : 20,
      page ? parseInt(page, 10) : 1,
    );
  }

  @Get('activity')
  @ApiOperation({ summary: 'Unified recent attendance activity (services + group meetings)' })
  @RequirePermission(ServiceAttendancePermission.VIEW)
  async getRecentActivity(
    @CurrentUser() user: any,
    @Campus() campus: string,
    @Query('branch') branch?: string,
    @Query('limit') limit?: string,
    @Query('page') page?: string,
    @Query('filter') filter?: string,
  ) {
    return this.attendanceService.getRecentActivity(
      campus,
      limit ? parseInt(limit, 10) : 20,
      page ? parseInt(page, 10) : 1,
      (filter as 'all' | 'services' | 'meetings') || 'all',
    );
  }

  @Get()
  @ApiOperation({ summary: 'List attendance records' })
  @RequirePermission(ServiceAttendancePermission.VIEW)
  async findAll(
    @Query() query: QueryAttendanceDto,
    @CurrentUser() user: any,
    @Campus() campus: string,
  ) {
    return this.attendanceService.findAll(query, campus);
  }

  @Get('stats')
  @ApiOperation({ summary: 'Attendance statistics' })
  @RequirePermission(ServiceAttendancePermission.VIEW_STATS)
  async getStats(
    @CurrentUser() user: any,
    @Campus() campus: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    const stats = await this.attendanceService.getStats(
      campus,
      startDate,
      endDate,
    );
    return { data: stats };
  }

  @Get('trends')
  @ApiOperation({ summary: 'Attendance trends over time' })
  @RequirePermission(ServiceAttendancePermission.VIEW_STATS)
  async getTrends(
    @CurrentUser() user: any,
    @Campus() campus: string,
    @Query('serviceType') serviceType?: string,
    @Query('months') months?: string,
  ) {
    const data = await this.attendanceService.getTrends(
      campus,
      serviceType,
      months ? parseInt(months, 10) : 6,
    );
    return { data };
  }

  @Get('retention')
  @ApiOperation({ summary: 'Retention cohort analysis' })
  @RequirePermission(ServiceAttendancePermission.VIEW_STATS)
  async getRetention(@CurrentUser() user: any, @Campus() campus: string) {
    const data = await this.attendanceService.getRetentionCohorts(campus);
    return { data };
  }

  @Get('frequency')
  @ApiOperation({ summary: 'Attendance frequency distribution' })
  @RequirePermission(ServiceAttendancePermission.VIEW_STATS)
  async getFrequency(
    @CurrentUser() user: any,
    @Campus() campus: string,
    @Query('days') days?: string,
  ) {
    const data = await this.attendanceService.getAttendanceFrequencyDistribution(
      campus,
      days ? parseInt(days, 10) : 90,
    );
    return { data };
  }

  @Get('service')
  @ApiOperation({ summary: 'Get attendees for a specific service' })
  @RequirePermission(ServiceAttendancePermission.VIEW)
  async getServiceAttendees(
    @CurrentUser() user: any,
    @Campus() campus: string,
    @Query('date') date: string,
    @Query('serviceType') serviceType: string,
    @Query('branch') branch?: string,
  ) {
    const data = await this.attendanceService.getServiceAttendees(
      new Date(date),
      serviceType,
      campus,
    );
    return { data };
  }

  @Get('member/:memberId')
  @ApiOperation({ summary: 'Get attendance history for a member' })
  @RequirePermission(ServiceAttendancePermission.VIEW_MEMBER_HISTORY)
  async getMemberHistory(
    @Param('memberId') memberId: string,
    @Query() query: QueryAttendanceDto,
  ) {
    return this.attendanceService.findByMember(memberId, query);
  }

  @Get('member/:memberId/summary')
  @ApiOperation({ summary: 'Get attendance summary for a member' })
  @RequirePermission(ServiceAttendancePermission.VIEW_MEMBER_HISTORY)
  async getMemberSummary(
    @Param('memberId') memberId: string,
    @Query('days') days?: string,
  ) {
    const data = await this.attendanceService.getMemberAttendanceSummary(
      memberId,
      days ? parseInt(days, 10) : 90,
    );
    return { data };
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update an attendance record' })
  @RequirePermission(ServiceAttendancePermission.UPDATE)
  async update(
    @Param('id') id: string,
    @Body() updates: Partial<CreateAttendanceDto>,
    @CurrentUser() user: any,
    @Campus() campus: string,
  ) {
    const record = await this.attendanceService.update(id, updates, campus);
    return { data: record };
  }

  @Post('mark-absent')
  @ApiOperation({ summary: 'Mark all non-present active members as absent for a service' })
  @RequirePermission(ServiceAttendancePermission.BULK_RECORD)
  async markAbsentees(
    @CurrentUser() user: any,
    @Campus() campus: string,
    @Body('serviceDate') serviceDate: string,
    @Body('serviceType') serviceType: string,
    @Body('branch') branch?: string,
  ) {
    const result = await this.attendanceService.markAbsentees(
      campus,
      new Date(serviceDate),
      serviceType,
    );
    return { data: result };
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete an attendance record' })
  @RequirePermission(ServiceAttendancePermission.DELETE)
  async delete(@Param('id') id: string, @CurrentUser() user: any, @Campus() campus: string) {
    await this.attendanceService.delete(id, campus);
    return { message: 'Attendance record deleted' };
  }

  // ─── Service Schedule CRUD (Admin) ────────────────────────────

  @Post('schedules')
  @ApiOperation({ summary: 'Create a service schedule' })
  @RequirePermission(ServiceAttendancePermission.MANAGE_SCHEDULES)
  async createSchedule(
    @Body() body: { name: string; scope: string; branch?: string; group?: string; dayOfWeek: string; time: string; frequency: string; attendanceWindowHours?: number },
    @CurrentUser() user: any,
  ) {
    const data = await this.attendanceService.createSchedule({
      ...body,
      createdBy: user.sub,
    } as any);
    return { data };
  }

  @Get('schedules')
  @ApiOperation({ summary: 'List service schedules' })
  @RequirePermission(ServiceAttendancePermission.VIEW)
  async getSchedules(
    @Query('scope') scope?: string,
    @Query('branch') branch?: string,
    @Query('group') group?: string,
  ) {
    const data = await this.attendanceService.getSchedules({
      scope,
      branch,
      group,
      isActive: true,
    });
    return { data };
  }

  @Get('schedules/all')
  @ApiOperation({ summary: 'List all service schedules (including inactive)' })
  @RequirePermission(ServiceAttendancePermission.VIEW)
  async getAllSchedules(
    @Query('scope') scope?: string,
    @Query('branch') branch?: string,
  ) {
    const data = await this.attendanceService.getSchedules({ scope, branch });
    return { data };
  }

  @Patch('schedules/:id')
  @ApiOperation({ summary: 'Update a service schedule' })
  @RequirePermission(ServiceAttendancePermission.MANAGE_SCHEDULES)
  async updateSchedule(
    @Param('id') id: string,
    @Body() body: Partial<{ name: string; dayOfWeek: string; time: string; frequency: string; attendanceWindowHours: number; isActive: boolean }>,
  ) {
    const data = await this.attendanceService.updateSchedule(id, body as any);
    return { data };
  }

  @Delete('schedules/:id')
  @ApiOperation({ summary: 'Delete a service schedule' })
  @RequirePermission(ServiceAttendancePermission.DELETE)
  async deleteSchedule(@Param('id') id: string) {
    await this.attendanceService.deleteSchedule(id);
    return { message: 'Schedule deleted' };
  }

  @Patch('schedules/:id/approve')
  @ApiOperation({ summary: 'Approve a pending schedule' })
  @RequirePermission(ServiceAttendancePermission.MANAGE_SCHEDULES)
  async approveSchedule(
    @Param('id') id: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.attendanceService.approveSchedule(id, user.sub);
    return { data };
  }

  @Patch('schedules/:id/reject')
  @ApiOperation({ summary: 'Reject a pending schedule' })
  @RequirePermission(ServiceAttendancePermission.MANAGE_SCHEDULES)
  async rejectSchedule(
    @Param('id') id: string,
    @Body() body: { reason?: string },
    @CurrentUser() user: any,
  ) {
    const data = await this.attendanceService.rejectSchedule(id, user.sub, body.reason);
    return { data };
  }
}

import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  UnauthorizedException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Model, Types } from 'mongoose';
import {
  ServiceAttendance,
  ServiceAttendanceDocument,
  AttendanceStatus,
  CheckInMethod,
  ServiceType,
} from './schemas/service-attendance.schema';
import { Member, MemberDocument } from '../members/schemas/member.schema';
import { Group, GroupDocument } from '../groups/schemas/group.schema';
import { Role, RoleDocument } from '../roles/schemas/role.schema';
import {
  ServiceSchedule,
  ServiceScheduleDocument,
  ScheduleScope,
  ScheduleStatus,
  getLastOccurrence,
} from './schemas/service-schedule.schema';
import { GroupType } from '../common/enums/group-types.enum';
import { MembershipStatus } from '../common/enums/member-status.enum';
import { CreateAttendanceDto } from './dto/create-attendance.dto';
import { BulkCheckInDto } from './dto/bulk-check-in.dto';
import { GroupMeetingAttendanceDto } from './dto/group-meeting-attendance.dto';
import { QueryAttendanceDto } from './dto/query-attendance.dto';

@Injectable()
export class ServiceAttendanceService {
  constructor(
    @InjectModel(ServiceAttendance.name)
    private readonly attendanceModel: Model<ServiceAttendanceDocument>,
    @InjectModel(Member.name)
    private readonly memberModel: Model<MemberDocument>,
    @InjectModel(Group.name)
    private readonly groupModel: Model<GroupDocument>,
    @InjectModel(Role.name)
    private readonly roleModel: Model<RoleDocument>,
    @InjectModel(ServiceSchedule.name)
    private readonly scheduleModel: Model<ServiceScheduleDocument>,
  ) {}

  async verifyGroupLeadership(groupId: string, userId: string) {
    const group = await this.groupModel
      .findById(groupId)
      .select('districtPastor unitHead members branch type')
      .exec();
    if (!group) throw new NotFoundException('Group not found');

    const leaders = [
      group.districtPastor?.toString(),
      group.unitHead?.toString(),
    ].filter(Boolean);

    if (!leaders.includes(userId)) {
      throw new ForbiddenException('You are not a leader of this group');
    }

    return group;
  }

  private async updateMemberEngagement(
    memberId: string,
    serviceDate: Date,
  ): Promise<void> {
    await this.memberModel.findByIdAndUpdate(memberId, {
      $set: { 'engagement.lastAttendance': serviceDate },
      $inc: { 'engagement.attendanceCount': 1 },
    });
  }

  async checkIn(
    dto: CreateAttendanceDto,
    checkedInBy: string,
    branch: string,
  ): Promise<ServiceAttendanceDocument> {
    const existing = await this.attendanceModel.findOne({
      member: dto.member,
      serviceDate: dto.serviceDate,
      serviceType: dto.serviceType,
    });

    if (existing) {
      throw new ConflictException(
        'Attendance already recorded for this member at this service',
      );
    }

    const record = new this.attendanceModel({
      ...dto,
      branch,
      checkedInBy,
      checkInTime: dto.checkInTime || new Date(),
      status: dto.status || AttendanceStatus.PRESENT,
      checkInMethod: dto.checkInMethod || CheckInMethod.MANUAL,
    });

    const saved = await record.save();
    this.updateMemberEngagement(dto.member, dto.serviceDate).catch(() => {});
    return saved;
  }

  async bulkCheckIn(
    dto: BulkCheckInDto,
    checkedInBy: string,
    branch: string,
  ): Promise<{ created: number; skipped: number }> {
    const existing = await this.attendanceModel.find({
      member: { $in: dto.memberIds },
      serviceDate: dto.serviceDate,
      serviceType: dto.serviceType,
    }).select('member').limit(5000);

    const existingMemberIds = new Set(
      existing.map((r) => r.member.toString()),
    );

    const newRecords = dto.memberIds
      .filter((id) => !existingMemberIds.has(id))
      .map((memberId) => ({
        member: memberId,
        branch,
        serviceDate: dto.serviceDate,
        serviceType: dto.serviceType,
        status: AttendanceStatus.PRESENT,
        checkInMethod: dto.checkInMethod || CheckInMethod.MANUAL,
        checkInTime: new Date(),
        checkedInBy,
        serviceReport: dto.serviceReport,
      }));

    if (newRecords.length > 0) {
      await this.attendanceModel.insertMany(newRecords, { ordered: false });
      Promise.all(
        newRecords.map((r) =>
          this.updateMemberEngagement(r.member as string, dto.serviceDate),
        ),
      ).catch(() => {});
    }

    return {
      created: newRecords.length,
      skipped: existingMemberIds.size,
    };
  }

  async recordGroupMeeting(
    dto: GroupMeetingAttendanceDto,
    checkedInBy: string,
    prefetchedGroup?: any,
  ): Promise<{ present: number; absent: number; skipped: number }> {
    const group = prefetchedGroup ?? await this.groupModel
      .findById(dto.groupId)
      .select('members branch type')
      .exec();
    if (!group) throw new NotFoundException('Group not found');

    // --- Enforce attendance window via applicable schedules ---
    const schedules = await this.getApplicableSchedulesForGroup(dto.groupId, group.branch);
    if (schedules.length > 0) {
      const meetingDate =
        dto.meetingDate instanceof Date
          ? dto.meetingDate
          : new Date(dto.meetingDate);

      const maxWindowHrs = Math.max(
        ...schedules.map((s) => s.attendanceWindowHours ?? 48),
      );
      const now = new Date();
      if (meetingDate > now) {
        throw new BadRequestException(
          'Cannot record attendance for a future date',
        );
      }
      const diffMs = now.getTime() - meetingDate.getTime();
      const windowMs = maxWindowHrs * 60 * 60 * 1000;
      if (diffMs > windowMs) {
        throw new BadRequestException(
          `Recording window closed. Attendance must be submitted within ${maxWindowHrs} hours of the meeting.`,
        );
      }
    }

    const serviceType = (dto.serviceType as ServiceType) || (
      group.type === GroupType.DISTRICT
        ? ServiceType.DISTRICT_MEETING
        : ServiceType.UNIT_MEETING
    );

    // --- Filter out inactive members ---
    const activeMemberIds = await this.memberModel
      .find({
        _id: { $in: group.members },
        isActive: true,
      })
      .select('_id')
      .limit(5000)
      .lean()
      .then((docs) => docs.map((d) => d._id.toString()));

    const presentSet = new Set(dto.presentMemberIds);

    const existing = await this.attendanceModel
      .find({
        group: new Types.ObjectId(dto.groupId),
        serviceDate: dto.meetingDate,
        serviceType,
      })
      .select('member')
      .limit(5000);
    const existingSet = new Set(existing.map((r) => r.member.toString()));

    const records = activeMemberIds
      .filter((id) => !existingSet.has(id))
      .map((memberId) => ({
        member: new Types.ObjectId(memberId),
        branch: group.branch,
        serviceDate: dto.meetingDate,
        serviceType,
        status: presentSet.has(memberId)
          ? AttendanceStatus.PRESENT
          : AttendanceStatus.ABSENT,
        checkInMethod: CheckInMethod.MANUAL,
        checkInTime: new Date(),
        checkedInBy: new Types.ObjectId(checkedInBy),
        group: new Types.ObjectId(dto.groupId),
        notes: dto.notes,
      }));

    let present = 0;
    let absent = 0;
    if (records.length > 0) {
      await this.attendanceModel.insertMany(records, { ordered: false });
      for (const r of records) {
        if (r.status === AttendanceStatus.PRESENT) {
          present++;
          this.updateMemberEngagement(
            r.member.toString(),
            dto.meetingDate,
          ).catch(() => {});
        } else {
          absent++;
        }
      }
    }

    return { present, absent, skipped: existingSet.size };
  }

  async getGroupMeetingHistory(
    groupId: string,
    limit = 10,
  ): Promise<any[]> {
    const meetings = await this.attendanceModel.aggregate([
      {
        $match: {
          group: new Types.ObjectId(groupId),
        },
      },
      {
        $group: {
          _id: { serviceDate: '$serviceDate', serviceType: '$serviceType' },
          present: {
            $sum: { $cond: [{ $eq: ['$status', AttendanceStatus.PRESENT] }, 1, 0] },
          },
          absent: {
            $sum: { $cond: [{ $eq: ['$status', AttendanceStatus.ABSENT] }, 1, 0] },
          },
          total: { $sum: 1 },
        },
      },
      { $sort: { '_id.serviceDate': -1 } },
      { $limit: limit },
    ]);

    return meetings.map((m) => ({
      date: m._id.serviceDate,
      serviceType: m._id.serviceType,
      present: m.present,
      absent: m.absent,
      total: m.total,
      rate: m.total > 0 ? Math.round((m.present / m.total) * 100) : 0,
    }));
  }

  async getGroupMeetingOverview(branchId?: string) {
    const branchFilter: any = branchId ? { branch: new Types.ObjectId(branchId) } : {};

    // Get all active districts and units
    const groups = await this.groupModel
      .find({
        type: { $in: [GroupType.DISTRICT, GroupType.UNIT] },
        isActive: true,
        ...branchFilter,
      })
      .select('_id name type members districtPastor unitHead')
      .limit(500)
      .exec();

    if (groups.length === 0) return [];

    const groupIds = groups.map((g: any) => g._id);

    // Aggregate meeting stats per group
    const stats = await this.attendanceModel.aggregate([
      {
        $match: {
          group: { $in: groupIds },
          serviceType: {
            $in: [ServiceType.DISTRICT_MEETING, ServiceType.UNIT_MEETING],
          },
        },
      },
      {
        $group: {
          _id: { group: '$group', date: '$serviceDate' },
          present: {
            $sum: { $cond: [{ $eq: ['$status', AttendanceStatus.PRESENT] }, 1, 0] },
          },
          absent: {
            $sum: { $cond: [{ $eq: ['$status', AttendanceStatus.ABSENT] }, 1, 0] },
          },
          total: { $sum: 1 },
        },
      },
      {
        $group: {
          _id: '$_id.group',
          totalMeetings: { $sum: 1 },
          lastMeetingDate: { $max: '$_id.date' },
          totalPresent: { $sum: '$present' },
          totalAbsent: { $sum: '$absent' },
          totalRecords: { $sum: '$total' },
        },
      },
    ]);

    const statsMap = new Map(
      stats.map((s) => [s._id.toString(), s]),
    );

    // Get leader names
    const leaderIds = groups
      .flatMap((g: any) => [g.districtPastor, g.unitHead].filter(Boolean))
      .map((id: any) => id.toString());
    const uniqueLeaderIds = [...new Set(leaderIds)];
    const leaders = uniqueLeaderIds.length > 0
      ? await this.memberModel
          .find({ _id: { $in: uniqueLeaderIds } })
          .select('_id firstName lastName')
          .limit(500)
          .exec()
      : [];
    const leaderMap = new Map(
      leaders.map((l) => [l._id.toString(), `${l.firstName} ${l.lastName}`]),
    );

    const allMemberIds = new Set<string>();
    for (const g of groups) {
      for (const m of (g as any).members || []) {
        allMemberIds.add(m.toString());
      }
    }

    const groupData = groups.map((g: any) => {
      const s = statsMap.get(g._id.toString());
      const leaderId = g.type === 'district' ? g.districtPastor : g.unitHead;
      return {
        _id: g._id,
        name: g.name,
        type: g.type,
        memberCount: g.members?.length || 0,
        leader: leaderId ? leaderMap.get(leaderId.toString()) || null : null,
        totalMeetings: s?.totalMeetings || 0,
        lastMeetingDate: s?.lastMeetingDate || null,
        avgAttendanceRate:
          s && s.totalRecords > 0
            ? Math.round((s.totalPresent / s.totalRecords) * 100)
            : 0,
      };
    });

    return { groups: groupData, uniqueMemberCount: allMemberIds.size };
  }

  async publicVerifyLeader(email: string, password: string) {
    const member = await this.memberModel
      .findOne({ email: email.toLowerCase(), isActive: true })
      .select('_id firstName lastName password branch district unit role additionalRoles')
      .exec();
    if (!member || !member.password) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const valid = await bcrypt.compare(password, member.password);
    if (!valid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    // Groups where this member is a formal leader
    const leaderGroups = await this.groupModel
      .find({
        type: { $in: [GroupType.DISTRICT, GroupType.UNIT] },
        isActive: true,
        $or: [
          { districtPastor: member._id },
          { unitHead: member._id },
          { assistantUnitHead: member._id },
        ],
      })
      .select('_id name type members')
      .limit(100)
      .exec();

    // Also check if member has attendance:record permission and a district/unit assigned
    const leaderGroupIds = new Set(leaderGroups.map((g: any) => g._id.toString()));
    const assignedGroupIds: string[] = [];
    if (member.district && !leaderGroupIds.has(member.district.toString())) {
      assignedGroupIds.push(member.district.toString());
    }
    if (member.unit && !leaderGroupIds.has(member.unit.toString())) {
      assignedGroupIds.push(member.unit.toString());
    }

    let assignedGroups: GroupDocument[] = [];
    if (assignedGroupIds.length > 0) {
      const roleIds = [member.role, ...(member.additionalRoles || [])].filter(Boolean);
      let hasPermission = false;
      if (roleIds.length > 0) {
        const roles = await this.roleModel
          .find({ _id: { $in: roleIds } })
          .populate('permissions', 'name')
          .limit(50)
          .exec();
        hasPermission = roles.some((r: any) =>
          r.permissions?.some((p: any) => p.name === 'attendance:record'),
        );
      }
      if (hasPermission) {
        assignedGroups = await this.groupModel
          .find({
            _id: { $in: assignedGroupIds },
            type: { $in: [GroupType.DISTRICT, GroupType.UNIT] },
            isActive: true,
          })
          .select('_id name type members')
          .limit(50)
          .exec();
      }
    }

    const allGroups = [...leaderGroups, ...assignedGroups];
    if (allGroups.length === 0) {
      throw new UnauthorizedException(
        'You are not a leader of any district or unit, or you do not have the required permission',
      );
    }

    // Collect all member IDs across groups and fetch their names + status
    const allMemberIds = [
      ...new Set(allGroups.flatMap((g: any) => g.members.map((m: any) => m.toString()))),
    ];
    const memberDocs = await this.memberModel
      .find({ _id: { $in: allMemberIds } })
      .select('_id firstName lastName membershipStatus')
      .limit(5000)
      .exec();
    const memberMap = new Map(
      memberDocs.map((m) => [m._id.toString(), { _id: m._id, firstName: m.firstName, lastName: m.lastName, membershipStatus: (m as any).membershipStatus }]),
    );

    return {
      leader: {
        _id: member._id,
        firstName: member.firstName,
        lastName: member.lastName,
      },
      groups: allGroups.map((g: any) => ({
        _id: g._id,
        name: g.name,
        type: g.type,
        members: g.members
          .map((id: any) => memberMap.get(id.toString()))
          .filter(Boolean)
          .filter((m: any) => {
            if (g.type === GroupType.DISTRICT && m.membershipStatus === MembershipStatus.DC) {
              return false;
            }
            return true;
          })
          .map(({ _id, firstName, lastName }: any) => ({ _id, firstName, lastName })),
      })),
    };
  }

  async selfCheckIn(
    identifier: string,
    serviceDate: Date,
    serviceType: string,
    branch: string,
    notes?: string,
    serviceTitle?: string,
  ): Promise<{ member: { firstName: string; lastName: string }; alreadyCheckedIn: boolean }> {
    const query = identifier.includes('@')
      ? { email: identifier.toLowerCase() }
      : { phone: identifier };

    const member = await this.memberModel.findOne({
      ...query,
      branch: new Types.ObjectId(branch),
      isActive: true,
    });

    if (!member) {
      throw new NotFoundException(
        'No active member found with that phone number or email in this campus',
      );
    }

    const existing = await this.attendanceModel.findOne({
      member: member._id,
      serviceDate,
      serviceType,
    });

    if (existing) {
      return {
        member: { firstName: member.firstName, lastName: member.lastName },
        alreadyCheckedIn: true,
      };
    }

    const record = new this.attendanceModel({
      member: member._id,
      branch: new Types.ObjectId(branch),
      serviceDate,
      serviceType,
      status: AttendanceStatus.PRESENT,
      checkInMethod: CheckInMethod.QR,
      checkInTime: new Date(),
      notes,
      serviceTitle,
    });

    await record.save();
    this.updateMemberEngagement(
      (member._id as Types.ObjectId).toString(),
      serviceDate,
    ).catch(() => {});

    return {
      member: { firstName: member.firstName, lastName: member.lastName },
      alreadyCheckedIn: false,
    };
  }

  async findAll(query: QueryAttendanceDto, userBranch: string) {
    const filter: any = {};

    if (query.branch) {
      filter.branch = query.branch;
    } else {
      filter.branch = userBranch;
    }

    if (query.member) filter.member = query.member;
    if (query.serviceType) filter.serviceType = query.serviceType;

    if (query.startDate || query.endDate) {
      filter.serviceDate = {};
      if (query.startDate) filter.serviceDate.$gte = new Date(query.startDate);
      if (query.endDate) filter.serviceDate.$lte = new Date(query.endDate);
    }

    const page = parseInt(query.page || '1', 10);
    const limit = Math.min(parseInt(query.limit || '50', 10), 200);
    const skip = (page - 1) * limit;
    const sortField = query.sortBy || 'serviceDate';
    const sortOrder = query.sortOrder === 'asc' ? 1 : -1;

    const [data, total] = await Promise.all([
      this.attendanceModel
        .find(filter)
        .sort({ [sortField]: sortOrder })
        .skip(skip)
        .limit(limit)
        .populate('member', 'firstName lastName email phone profilePicture')
        .populate('checkedInBy', 'firstName lastName')
        .exec(),
      this.attendanceModel.countDocuments(filter),
    ]);

    return { data, total, page, limit };
  }

  async findByMember(memberId: string, query: QueryAttendanceDto) {
    const filter: any = { member: memberId };

    if (query.serviceType) filter.serviceType = query.serviceType;
    if (query.startDate || query.endDate) {
      filter.serviceDate = {};
      if (query.startDate) filter.serviceDate.$gte = new Date(query.startDate);
      if (query.endDate) filter.serviceDate.$lte = new Date(query.endDate);
    }

    const page = parseInt(query.page || '1', 10);
    const limit = Math.min(parseInt(query.limit || '50', 10), 200);
    const skip = (page - 1) * limit;

    const [data, total] = await Promise.all([
      this.attendanceModel
        .find(filter)
        .sort({ serviceDate: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.attendanceModel.countDocuments(filter),
    ]);

    return { data, total, page, limit };
  }

  async getServiceSessions(branch: string, limit = 20, page = 1) {
    const skip = (page - 1) * limit;
    const match: any = {
      branch: new Types.ObjectId(branch),
      serviceType: {
        $nin: [ServiceType.DISTRICT_MEETING, ServiceType.UNIT_MEETING],
      },
    };

    const [sessions, totalAgg] = await Promise.all([
      this.attendanceModel.aggregate([
        { $match: match },
        {
          $group: {
            _id: { serviceDate: '$serviceDate', serviceType: '$serviceType' },
            totalCheckedIn: {
              $sum: { $cond: [{ $ne: ['$status', AttendanceStatus.ABSENT] }, 1, 0] },
            },
            totalPresent: {
              $sum: { $cond: [{ $eq: ['$status', AttendanceStatus.PRESENT] }, 1, 0] },
            },
            totalLate: {
              $sum: { $cond: [{ $eq: ['$status', AttendanceStatus.LATE] }, 1, 0] },
            },
            totalAbsent: {
              $sum: { $cond: [{ $eq: ['$status', AttendanceStatus.ABSENT] }, 1, 0] },
            },
            total: { $sum: 1 },
            serviceTitle: { $first: '$serviceTitle' },
            lastCheckIn: { $max: '$checkInTime' },
          },
        },
        { $sort: { '_id.serviceDate': -1 } },
        { $skip: skip },
        { $limit: limit },
      ]),
      this.attendanceModel.aggregate([
        { $match: match },
        {
          $group: {
            _id: { serviceDate: '$serviceDate', serviceType: '$serviceType' },
          },
        },
        { $count: 'total' },
      ]),
    ]);

    const total = totalAgg[0]?.total || 0;

    return {
      data: sessions.map((s) => ({
        serviceDate: s._id.serviceDate,
        serviceType: s._id.serviceType,
        serviceTitle: s.serviceTitle || null,
        totalCheckedIn: s.totalCheckedIn,
        totalPresent: s.totalPresent,
        totalLate: s.totalLate,
        totalAbsent: s.totalAbsent,
        total: s.total,
        lastCheckIn: s.lastCheckIn,
      })),
      total,
      page,
      limit,
    };
  }

  async getRecentActivity(branch: string, limit = 20, page = 1, filter: 'all' | 'services' | 'meetings' = 'all') {
    const branchOid = new Types.ObjectId(branch);
    const ninetyDaysAgo = new Date();
    ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);

    // 1. Service sessions (non-meeting types)
    const serviceSessions = filter === 'meetings' ? [] : await this.attendanceModel.aggregate([
      {
        $match: {
          branch: branchOid,
          serviceDate: { $gte: ninetyDaysAgo },
          serviceType: { $nin: [ServiceType.DISTRICT_MEETING, ServiceType.UNIT_MEETING] },
        },
      },
      {
        $group: {
          _id: { serviceDate: '$serviceDate', serviceType: '$serviceType' },
          totalPresent: { $sum: { $cond: [{ $eq: ['$status', AttendanceStatus.PRESENT] }, 1, 0] } },
          totalLate: { $sum: { $cond: [{ $eq: ['$status', AttendanceStatus.LATE] }, 1, 0] } },
          totalAbsent: { $sum: { $cond: [{ $eq: ['$status', AttendanceStatus.ABSENT] }, 1, 0] } },
          total: { $sum: 1 },
          serviceTitle: { $first: '$serviceTitle' },
        },
      },
    ]);

    // 2. Group meeting sessions
    const meetingSessions = filter === 'services' ? [] : await this.attendanceModel.aggregate([
      {
        $match: {
          branch: branchOid,
          serviceDate: { $gte: ninetyDaysAgo },
          serviceType: { $in: [ServiceType.DISTRICT_MEETING, ServiceType.UNIT_MEETING] },
          group: { $exists: true, $ne: null },
        },
      },
      {
        $group: {
          _id: { group: '$group', serviceDate: '$serviceDate', serviceType: '$serviceType' },
          totalPresent: { $sum: { $cond: [{ $eq: ['$status', AttendanceStatus.PRESENT] }, 1, 0] } },
          totalAbsent: { $sum: { $cond: [{ $eq: ['$status', AttendanceStatus.ABSENT] }, 1, 0] } },
          total: { $sum: 1 },
        },
      },
    ]);

    // Look up group names for meeting sessions
    const groupIds = [...new Set(meetingSessions.map((m) => m._id.group.toString()))];
    const groups = groupIds.length > 0
      ? await this.groupModel.find({ _id: { $in: groupIds } }).select('_id name type').limit(500).exec()
      : [];
    const groupMap = new Map(groups.map((g: any) => [g._id.toString(), { name: g.name, type: g.type }]));

    // 3. Build unified list
    const serviceRows = serviceSessions.map((s) => {
      const present = s.totalPresent + s.totalLate;
      return {
        kind: 'service' as const,
        serviceDate: s._id.serviceDate,
        serviceType: s._id.serviceType,
        serviceTitle: s.serviceTitle || null,
        groupId: null,
        groupName: null,
        groupType: null,
        totalPresent: present,
        totalAbsent: s.totalAbsent,
        total: s.total,
        rate: s.total > 0 ? Math.round((present / s.total) * 100) : 0,
      };
    });

    const meetingRows = meetingSessions.map((m) => {
      const g = groupMap.get(m._id.group.toString());
      return {
        kind: 'meeting' as const,
        serviceDate: m._id.serviceDate,
        serviceType: m._id.serviceType,
        serviceTitle: g?.name || null,
        groupId: m._id.group.toString(),
        groupName: g?.name || null,
        groupType: g?.type || null,
        totalPresent: m.totalPresent,
        totalAbsent: m.totalAbsent,
        total: m.total,
        rate: m.total > 0 ? Math.round((m.totalPresent / m.total) * 100) : 0,
      };
    });

    const all = [...serviceRows, ...meetingRows].sort(
      (a, b) => new Date(b.serviceDate).getTime() - new Date(a.serviceDate).getTime(),
    );

    const total = all.length;
    const skip = (page - 1) * limit;
    return { data: all.slice(skip, skip + limit), total, page, limit };
  }

  async getServiceAttendees(
    serviceDate: Date,
    serviceType: string,
    branch: string,
  ) {
    const filter: any = { serviceDate, serviceType };
    if (branch) {
      filter.branch = new Types.ObjectId(branch);
    }
    return this.attendanceModel
      .find(filter)
      .populate('member', 'firstName lastName email phone profilePicture')
      .sort({ checkInTime: 1 })
      .limit(5000)
      .exec();
  }

  async update(
    id: string,
    updates: Partial<CreateAttendanceDto>,
    callerBranch?: string,
  ): Promise<ServiceAttendanceDocument> {
    const record = await this.attendanceModel.findById(id).exec();
    if (!record) {
      throw new NotFoundException('Attendance record not found');
    }
    if (callerBranch && record.branch?.toString() !== callerBranch) {
      throw new ForbiddenException('Cannot update attendance from another branch');
    }

    Object.assign(record, updates);
    return record.save();
  }

  async delete(id: string, callerBranch?: string): Promise<void> {
    const record = await this.attendanceModel.findById(id).exec();
    if (!record) {
      throw new NotFoundException('Attendance record not found');
    }
    if (callerBranch && record.branch?.toString() !== callerBranch) {
      throw new ForbiddenException('Cannot delete attendance from another branch');
    }
    await record.deleteOne();
  }

  async getStats(branch: string, startDate?: string, endDate?: string) {
    const match: any = { branch: new Types.ObjectId(branch) };

    if (startDate || endDate) {
      match.serviceDate = {};
      if (startDate) match.serviceDate.$gte = new Date(startDate);
      if (endDate) match.serviceDate.$lte = new Date(endDate);
    }

    const [totalRecords, uniqueMembers, byServiceType, byStatus] =
      await Promise.all([
        this.attendanceModel.countDocuments(match),
        this.attendanceModel.distinct('member', match).then((ids) => ids.length),
        this.attendanceModel.aggregate([
          { $match: match },
          { $group: { _id: '$serviceType', count: { $sum: 1 } } },
          { $sort: { count: -1 } },
        ]),
        this.attendanceModel.aggregate([
          { $match: match },
          { $group: { _id: '$status', count: { $sum: 1 } } },
        ]),
      ]);

    return {
      totalRecords,
      uniqueMembers,
      byServiceType: byServiceType.map((s) => ({
        serviceType: s._id,
        count: s.count,
      })),
      byStatus: byStatus.map((s) => ({ status: s._id, count: s.count })),
    };
  }

  async getTrends(
    branch: string,
    serviceType?: string,
    months: number = 6,
  ) {
    const startDate = new Date();
    startDate.setMonth(startDate.getMonth() - months);

    const match: any = {
      branch: new Types.ObjectId(branch),
      serviceDate: { $gte: startDate },
    };
    if (serviceType) match.serviceType = serviceType;

    return this.attendanceModel.aggregate([
      { $match: match },
      {
        $group: {
          _id: {
            year: { $year: '$serviceDate' },
            month: { $month: '$serviceDate' },
            week: { $isoWeek: '$serviceDate' },
          },
          uniqueMembers: { $addToSet: '$member' },
          totalCheckIns: { $sum: 1 },
        },
      },
      {
        $project: {
          _id: 0,
          year: '$_id.year',
          month: '$_id.month',
          week: '$_id.week',
          uniqueMembers: { $size: '$uniqueMembers' },
          totalCheckIns: 1,
        },
      },
      { $sort: { year: 1, month: 1, week: 1 } },
    ]);
  }

  async getMemberAttendanceSummary(memberId: string, days: number = 90) {
    const since = new Date();
    since.setDate(since.getDate() - days);

    const match = {
      member: new Types.ObjectId(memberId),
      serviceDate: { $gte: since },
    };

    const [records, byType] = await Promise.all([
      this.attendanceModel.countDocuments(match),
      this.attendanceModel.aggregate([
        { $match: match },
        { $group: { _id: '$serviceType', count: { $sum: 1 } } },
      ]),
    ]);

    const lastAttendance = await this.attendanceModel
      .findOne({ member: memberId })
      .sort({ serviceDate: -1 })
      .select('serviceDate serviceType')
      .exec();

    return {
      totalInPeriod: records,
      periodDays: days,
      byServiceType: byType.map((t) => ({
        serviceType: t._id,
        count: t.count,
      })),
      lastAttendance: lastAttendance
        ? {
            date: lastAttendance.serviceDate,
            serviceType: lastAttendance.serviceType,
          }
        : null,
    };
  }

  async getRetentionCohorts(branch: string) {
    const now = new Date();
    const periods = [30, 60, 90, 180, 365];

    const cohorts = await Promise.all(
      periods.map(async (days) => {
        const since = new Date(now);
        since.setDate(since.getDate() - days);

        const activeMembers = await this.attendanceModel.distinct('member', {
          branch: new Types.ObjectId(branch),
          serviceDate: { $gte: since },
        });

        return { days, activeCount: activeMembers.length };
      }),
    );

    return cohorts;
  }

  async getAttendanceFrequencyDistribution(
    branch: string,
    days: number = 90,
  ) {
    const since = new Date();
    since.setDate(since.getDate() - days);

    const distribution = await this.attendanceModel.aggregate([
      {
        $match: {
          branch: new Types.ObjectId(branch),
          serviceDate: { $gte: since },
        },
      },
      { $group: { _id: '$member', count: { $sum: 1 } } },
      {
        $bucket: {
          groupBy: '$count',
          boundaries: [1, 2, 4, 8, 13, 26, 52, 1000],
          default: '52+',
          output: { members: { $sum: 1 } },
        },
      },
    ]);

    return distribution;
  }

  private readonly logger = new Logger(ServiceAttendanceService.name);

  async markAbsentees(
    branch: string,
    serviceDate: Date,
    serviceType: string,
  ): Promise<{ marked: number }> {
    const branchId = new Types.ObjectId(branch);

    const presentIds = await this.attendanceModel
      .distinct('member', { branch: branchId, serviceDate, serviceType })
      .then((ids) => ids.map((id) => id.toString()));

    const presentSet = new Set(presentIds);

    const activeMembers = await this.memberModel.find(
      {
        branch: branchId,
        isActive: true,
        membershipStatus: { $nin: [MembershipStatus.LEFT, MembershipStatus.RELOCATED] },
      },
      '_id',
    ).limit(10000);

    const absentRecords = activeMembers
      .filter((m) => !presentSet.has(m._id.toString()))
      .map((m) => ({
        member: m._id,
        branch: branchId,
        serviceDate,
        serviceType,
        status: AttendanceStatus.ABSENT,
        checkInMethod: CheckInMethod.MANUAL,
      }));

    if (absentRecords.length === 0) return { marked: 0 };

    await this.attendanceModel.insertMany(absentRecords, { ordered: false }).catch(() => {});

    return { marked: absentRecords.length };
  }

  @Cron(CronExpression.EVERY_HOUR)
  async handleAutoAbsent() {
    const sixHoursAgo = new Date(Date.now() - 6 * 60 * 60 * 1000);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const recentServices = await this.attendanceModel.aggregate([
      {
        $match: {
          serviceDate: { $gte: today },
          createdAt: { $lte: sixHoursAgo },
        },
      },
      {
        $group: {
          _id: { branch: '$branch', serviceDate: '$serviceDate', serviceType: '$serviceType' },
        },
      },
    ]);

    for (const svc of recentServices) {
      const { branch, serviceDate, serviceType } = svc._id;

      const alreadyHasAbsent = await this.attendanceModel.exists({
        branch,
        serviceDate,
        serviceType,
        status: AttendanceStatus.ABSENT,
      });
      if (alreadyHasAbsent) continue;

      const result = await this.markAbsentees(
        branch.toString(),
        serviceDate,
        serviceType,
      );
      if (result.marked > 0) {
        this.logger.log(
          `Auto-marked ${result.marked} absentees for ${serviceType} on ${serviceDate.toISOString().split('T')[0]}`,
        );
      }
    }
  }

  // ─── Service Schedule CRUD ───────────────────────────────────────

  async createSchedule(data: Partial<ServiceSchedule> & { createdBy?: string }) {
    if (data.scope === ScheduleScope.BRANCH && !data.branch) {
      throw new BadRequestException('Branch is required for branch-scoped schedules');
    }
    if (data.scope === ScheduleScope.GROUP && !data.group) {
      throw new BadRequestException('Group is required for group-scoped schedules');
    }
    return this.scheduleModel.create({ ...data, status: ScheduleStatus.APPROVED });
  }

  async updateSchedule(id: string, data: Partial<ServiceSchedule>) {
    const schedule = await this.scheduleModel.findByIdAndUpdate(id, data, { new: true });
    if (!schedule) throw new NotFoundException('Schedule not found');
    return schedule;
  }

  async deleteSchedule(id: string) {
    const result = await this.scheduleModel.findByIdAndDelete(id);
    if (!result) throw new NotFoundException('Schedule not found');
  }

  async getSchedules(filter: {
    scope?: string;
    branch?: string;
    group?: string;
    isActive?: boolean;
  }) {
    const query: any = {};
    if (filter.scope) query.scope = filter.scope;
    if (filter.branch) query.branch = new Types.ObjectId(filter.branch);
    if (filter.group) query.group = new Types.ObjectId(filter.group);
    if (filter.isActive !== undefined) query.isActive = filter.isActive;
    return this.scheduleModel
      .find(query)
      .populate('branch', 'name')
      .populate('group', 'name type')
      .populate('proposedBy', 'firstName lastName')
      .populate('approvedBy', 'firstName lastName')
      .sort({ status: 1, scope: 1, name: 1 })
      .limit(500)
      .exec();
  }

  // ─── Public: email-only leader verification with active meetings ──

  async publicVerifyLeaderByEmail(email: string) {
    const member = await this.memberModel
      .findOne({ email: email.toLowerCase(), isActive: true })
      .select('_id firstName lastName branch district unit role additionalRoles')
      .exec();
    if (!member) {
      throw new UnauthorizedException('No active account found with this email');
    }

    // Groups where this member is a formal leader
    const leaderGroups = await this.groupModel
      .find({
        type: { $in: [GroupType.DISTRICT, GroupType.UNIT] },
        isActive: true,
        $or: [
          { districtPastor: member._id },
          { unitHead: member._id },
          { assistantUnitHead: member._id },
        ],
      })
      .select('_id name type members branch')
      .limit(100)
      .exec();

    // Also check permission-based access (same as publicVerifyLeader)
    const leaderGroupIds = new Set(leaderGroups.map((g: any) => g._id.toString()));
    const assignedGroupIds: string[] = [];
    if (member.district && !leaderGroupIds.has(member.district.toString())) {
      assignedGroupIds.push(member.district.toString());
    }
    if (member.unit && !leaderGroupIds.has(member.unit.toString())) {
      assignedGroupIds.push(member.unit.toString());
    }

    let assignedGroups: GroupDocument[] = [];
    if (assignedGroupIds.length > 0) {
      const roleIds = [member.role, ...(member.additionalRoles || [])].filter(Boolean);
      let hasPermission = false;
      if (roleIds.length > 0) {
        const roles = await this.roleModel
          .find({ _id: { $in: roleIds } })
          .populate('permissions', 'name')
          .limit(50)
          .exec();
        hasPermission = roles.some((r: any) =>
          r.permissions?.some((p: any) => p.name === 'attendance:record'),
        );
      }
      if (hasPermission) {
        assignedGroups = await this.groupModel
          .find({
            _id: { $in: assignedGroupIds },
            type: { $in: [GroupType.DISTRICT, GroupType.UNIT] },
            isActive: true,
          })
          .select('_id name type members branch')
          .limit(50)
          .exec();
      }
    }

    const allGroups = [...leaderGroups, ...assignedGroups];
    if (allGroups.length === 0) {
      throw new UnauthorizedException(
        'You are not a leader of any district or unit',
      );
    }

    // Fetch member names + membershipStatus (to filter DC from district groups)
    const allMemberIds = [
      ...new Set(allGroups.flatMap((g: any) => g.members.map((m: any) => m.toString()))),
    ];
    const memberDocs = await this.memberModel
      .find({ _id: { $in: allMemberIds } })
      .select('_id firstName lastName membershipStatus')
      .limit(5000)
      .exec();
    const memberMap = new Map(
      memberDocs.map((m) => [m._id.toString(), { _id: m._id, firstName: m.firstName, lastName: m.lastName, membershipStatus: (m as any).membershipStatus }]),
    );

    // Fetch applicable service schedules and compute active meeting windows
    const now = new Date();
    const branchIds = [...new Set(allGroups.map((g: any) => g.branch?.toString()).filter(Boolean))];
    const groupIds = allGroups.map((g: any) => g._id.toString());

    const schedules = await this.scheduleModel
      .find({
        isActive: true,
        status: ScheduleStatus.APPROVED,
        $or: [
          { scope: ScheduleScope.GLOBAL },
          { scope: ScheduleScope.BRANCH, branch: { $in: branchIds.map((id) => new Types.ObjectId(id)) } },
          { scope: ScheduleScope.GROUP, group: { $in: groupIds.map((id) => new Types.ObjectId(id)) } },
        ],
      })
      .limit(500)
      .exec();

    // Build active meeting windows
    const activeMeetings: Array<{
      scheduleId: string;
      scheduleName: string;
      scope: string;
      meetingDate: string;
      meetingTime: string;
      deadlineAt: string;
      remainingMs: number;
      applicableGroupIds: string[];
    }> = [];

    for (const schedule of schedules) {
      const lastOccurrence = getLastOccurrence(schedule, now);
      if (!lastOccurrence) continue;

      const deadline = new Date(lastOccurrence.getTime() + schedule.attendanceWindowHours * 60 * 60 * 1000);
      if (deadline <= now) continue; // window expired

      // Determine which of the leader's groups this schedule applies to
      let applicable: string[];
      if (schedule.scope === ScheduleScope.GLOBAL) {
        applicable = groupIds;
      } else if (schedule.scope === ScheduleScope.BRANCH) {
        applicable = allGroups
          .filter((g: any) => g.branch?.toString() === schedule.branch?.toString())
          .map((g: any) => g._id.toString());
      } else {
        applicable = groupIds.includes(schedule.group?.toString() || '')
          ? [schedule.group!.toString()]
          : [];
      }
      if (applicable.length === 0) continue;

      activeMeetings.push({
        scheduleId: (schedule as any)._id.toString(),
        scheduleName: schedule.name,
        scope: schedule.scope,
        meetingDate: lastOccurrence.toISOString(),
        meetingTime: schedule.time,
        deadlineAt: deadline.toISOString(),
        remainingMs: deadline.getTime() - now.getTime(),
        applicableGroupIds: applicable,
      });
    }

    return {
      leader: {
        _id: member._id,
        firstName: member.firstName,
        lastName: member.lastName,
      },
      groups: allGroups.map((g: any) => ({
        _id: g._id,
        name: g.name,
        type: g.type,
        members: g.members
          .map((id: any) => memberMap.get(id.toString()))
          .filter(Boolean)
          .filter((m: any) => {
            if (g.type === GroupType.DISTRICT && m.membershipStatus === MembershipStatus.DC) {
              return false;
            }
            return true;
          })
          .map(({ _id, firstName, lastName }: any) => ({ _id, firstName, lastName })),
      })),
      activeMeetings,
    };
  }

  async publicRecordScheduledAttendance(body: {
    email: string;
    scheduleId: string;
    groupId: string;
    presentMemberIds: string[];
    notes?: string;
  }) {
    // Verify leader by email
    const member = await this.memberModel
      .findOne({ email: body.email.toLowerCase(), isActive: true })
      .select('_id')
      .exec();
    if (!member) throw new UnauthorizedException('Invalid email');

    // Verify the schedule is active and the window is still open
    const schedule = await this.scheduleModel.findById(body.scheduleId).exec();
    if (!schedule || !schedule.isActive) {
      throw new NotFoundException('Schedule not found');
    }

    const now = new Date();
    const lastOccurrence = getLastOccurrence(schedule, now);
    if (!lastOccurrence) {
      throw new BadRequestException('Could not determine meeting date');
    }

    const deadline = new Date(lastOccurrence.getTime() + schedule.attendanceWindowHours * 60 * 60 * 1000);
    if (deadline <= now) {
      throw new BadRequestException('The attendance window for this meeting has closed');
    }

    // Verify the leader actually leads this group
    const group = await this.groupModel
      .findById(body.groupId)
      .select('_id members branch type districtPastor unitHead assistantUnitHead')
      .exec();
    if (!group) throw new NotFoundException('Group not found');

    const leaderId = member._id.toString();
    const isLeader =
      group.districtPastor?.toString() === leaderId ||
      (group as any).unitHead?.toString() === leaderId ||
      (group as any).assistantUnitHead?.toString() === leaderId;
    if (!isLeader) {
      // Check permission-based access
      const fullMember = await this.memberModel.findById(member._id).select('role additionalRoles district unit').exec();
      const memberGroupIds = [fullMember?.district?.toString(), fullMember?.unit?.toString()].filter(Boolean);
      if (!memberGroupIds.includes(body.groupId)) {
        throw new UnauthorizedException('You do not lead this group');
      }
    }

    // Record attendance using existing method
    const serviceType = group.type === GroupType.DISTRICT
      ? ServiceType.DISTRICT_MEETING
      : ServiceType.UNIT_MEETING;

    // Map to the correct service type based on schedule scope
    let resolvedServiceType = serviceType;
    if (schedule.scope === ScheduleScope.GLOBAL || schedule.scope === ScheduleScope.BRANCH) {
      const name = schedule.name.toLowerCase();
      if (name.includes('sunday')) resolvedServiceType = ServiceType.SUNDAY_SERVICE;
      else if (name.includes('bible study')) resolvedServiceType = ServiceType.BIBLE_STUDY;
      else if (name.includes('worker')) resolvedServiceType = ServiceType.WORKERS_MEETING;
      else resolvedServiceType = ServiceType.OTHER;
    }

    return this.recordGroupMeeting(
      {
        groupId: body.groupId,
        meetingDate: lastOccurrence,
        presentMemberIds: body.presentMemberIds,
        notes: body.notes,
        serviceType: resolvedServiceType,
      },
      leaderId,
    );
  }

  // ─── Leader self-service schedule proposal ───────────────────────

  async getMyGroups(memberId: string) {
    return this.groupModel
      .find({
        type: { $in: [GroupType.DISTRICT, GroupType.UNIT] },
        isActive: true,
        $or: [
          { districtPastor: new Types.ObjectId(memberId) },
          { unitHead: new Types.ObjectId(memberId) },
          { assistantUnitHead: new Types.ObjectId(memberId) },
        ],
      })
      .select('_id name type branch')
      .populate('branch', 'name')
      .limit(100)
      .exec();
  }

  async proposeSchedule(memberId: string, data: {
    groupId: string;
    name: string;
    dayOfWeek: string;
    time: string;
    frequency: string;
    attendanceWindowHours?: number;
  }) {
    const group = await this.groupModel
      .findById(data.groupId)
      .select('_id name type branch districtPastor unitHead assistantUnitHead')
      .exec();
    if (!group) throw new NotFoundException('Group not found');

    const isLeader =
      group.districtPastor?.toString() === memberId ||
      (group as any).unitHead?.toString() === memberId ||
      (group as any).assistantUnitHead?.toString() === memberId;
    if (!isLeader) {
      throw new ForbiddenException('You are not a leader of this group');
    }

    return this.scheduleModel.create({
      name: data.name,
      scope: ScheduleScope.GROUP,
      group: new Types.ObjectId(data.groupId),
      branch: group.branch,
      dayOfWeek: data.dayOfWeek,
      time: data.time,
      frequency: data.frequency,
      attendanceWindowHours: data.attendanceWindowHours ?? 48,
      status: ScheduleStatus.PENDING,
      proposedBy: new Types.ObjectId(memberId),
      createdBy: new Types.ObjectId(memberId),
    });
  }

  async updateProposedSchedule(
    scheduleId: string,
    memberId: string,
    data: {
      name?: string;
      dayOfWeek?: string;
      time?: string;
      frequency?: string;
      attendanceWindowHours?: number;
    },
  ) {
    const schedule = await this.scheduleModel.findById(scheduleId).exec();
    if (!schedule) throw new NotFoundException('Schedule not found');

    if (schedule.proposedBy?.toString() !== memberId) {
      throw new ForbiddenException('You can only edit schedules you proposed');
    }

    const timeChanged =
      (data.dayOfWeek && data.dayOfWeek !== schedule.dayOfWeek) ||
      (data.time && data.time !== schedule.time);

    const updates: any = {};
    if (data.name) updates.name = data.name;
    if (data.dayOfWeek) updates.dayOfWeek = data.dayOfWeek;
    if (data.time) updates.time = data.time;
    if (data.frequency) updates.frequency = data.frequency;
    if (data.attendanceWindowHours !== undefined)
      updates.attendanceWindowHours = data.attendanceWindowHours;

    if (timeChanged && schedule.status === ScheduleStatus.APPROVED) {
      updates.status = ScheduleStatus.PENDING;
      updates.rejectionReason = undefined;
    }

    return this.scheduleModel.findByIdAndUpdate(scheduleId, updates, { new: true }).exec();
  }

  async getLeaderSchedules(memberId: string) {
    const groups = await this.groupModel
      .find({
        type: { $in: [GroupType.DISTRICT, GroupType.UNIT] },
        isActive: true,
        $or: [
          { districtPastor: new Types.ObjectId(memberId) },
          { unitHead: new Types.ObjectId(memberId) },
          { assistantUnitHead: new Types.ObjectId(memberId) },
        ],
      })
      .select('_id')
      .limit(100)
      .exec();

    if (groups.length === 0) return [];

    const groupIds = groups.map((g: any) => g._id);
    return this.scheduleModel
      .find({ group: { $in: groupIds } })
      .populate('group', 'name type')
      .populate('proposedBy', 'firstName lastName')
      .sort({ createdAt: -1 })
      .limit(500)
      .exec();
  }

  async approveSchedule(scheduleId: string, userId: string) {
    const schedule = await this.scheduleModel.findByIdAndUpdate(
      scheduleId,
      {
        status: ScheduleStatus.APPROVED,
        approvedBy: new Types.ObjectId(userId),
        rejectionReason: undefined,
      },
      { new: true },
    ).exec();
    if (!schedule) throw new NotFoundException('Schedule not found');
    return schedule;
  }

  async rejectSchedule(scheduleId: string, userId: string, reason?: string) {
    const schedule = await this.scheduleModel.findByIdAndUpdate(
      scheduleId,
      {
        status: ScheduleStatus.REJECTED,
        approvedBy: new Types.ObjectId(userId),
        rejectionReason: reason || undefined,
      },
      { new: true },
    ).exec();
    if (!schedule) throw new NotFoundException('Schedule not found');
    return schedule;
  }

  async getApplicableSchedulesForGroup(groupId: string, branchId?: Types.ObjectId | string) {
    let branch = branchId;
    if (!branch) {
      const group = await this.groupModel
        .findById(groupId)
        .select('branch')
        .exec();
      if (!group) throw new NotFoundException('Group not found');
      branch = group.branch;
    }

    return this.scheduleModel
      .find({
        isActive: true,
        status: ScheduleStatus.APPROVED,
        $or: [
          { scope: ScheduleScope.GLOBAL },
          { scope: ScheduleScope.BRANCH, branch },
          { scope: ScheduleScope.GROUP, group: new Types.ObjectId(groupId) },
        ],
      })
      .select('name scope dayOfWeek time frequency attendanceWindowHours')
      .sort({ scope: 1, name: 1 })
      .limit(500)
      .exec();
  }
}

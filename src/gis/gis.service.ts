import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Member, MemberDocument } from '../members/schemas/member.schema';
import { FirstTimer, FirstTimerDocument } from '../first-timers/schemas/first-timer.schema';
import {
  ServiceAttendance,
  ServiceAttendanceDocument,
  ServiceType,
  AttendanceStatus,
} from '../service-attendance/schemas/service-attendance.schema';
import {
  ServiceReport,
  ServiceReportDocument,
} from '../service-reports/schemas/service-report.schema';
import { Group, GroupDocument } from '../groups/schemas/group.schema';
import {
  WorkerTrainee,
  WorkerTraineeDocument,
} from '../workers-training/schemas/worker-trainee.schema';
import {
  WorkforceRating,
  WorkforceRatingDocument,
} from '../workforce-rating/schemas/workforce-rating.schema';
import { FunnelStage } from '../common/enums/funnel-stage.enum';
import { MembershipStatus } from '../common/enums/member-status.enum';
import { GroupType } from '../common/enums/group-types.enum';
import { WorkersTrainingStatus } from '../common/enums/workers-training.enum';

const SUNDAY_SERVICE_TYPES = [
  ServiceType.SUNDAY_SERVICE,
  ServiceType.SUNDAY_FIRST_SERVICE,
  ServiceType.SUNDAY_SECOND_SERVICE,
];

const LEADER_STATUSES = [
  MembershipStatus.LXL,
  MembershipStatus.DIRECTOR,
  MembershipStatus.PASTOR,
  MembershipStatus.CAMPUS_PASTOR,
  MembershipStatus.SENIOR_PASTOR,
];

@Injectable()
export class GisService {
  private readonly logger = new Logger(GisService.name);

  constructor(
    @InjectModel(Member.name) private readonly memberModel: Model<MemberDocument>,
    @InjectModel(FirstTimer.name) private readonly firstTimerModel: Model<FirstTimerDocument>,
    @InjectModel(ServiceAttendance.name) private readonly attendanceModel: Model<ServiceAttendanceDocument>,
    @InjectModel(ServiceReport.name) private readonly serviceReportModel: Model<ServiceReportDocument>,
    @InjectModel(Group.name) private readonly groupModel: Model<GroupDocument>,
    @InjectModel(WorkerTrainee.name) private readonly traineeModel: Model<WorkerTraineeDocument>,
    @InjectModel(WorkforceRating.name) private readonly workforceRatingModel: Model<WorkforceRatingDocument>,
  ) {}

  /**
   * Get IDs of operational accounts so their attendance records are excluded from stats.
   */
  private async getOperationalMemberIds(branchFilter: any): Promise<Types.ObjectId[]> {
    const ops = await this.memberModel
      .find({ ...branchFilter, accountType: 'operational' })
      .select('_id')
      .lean();
    return ops.map((m) => m._id as Types.ObjectId);
  }

  async getDashboard(
    branch?: string,
    startDate?: Date,
    endDate?: Date,
    scope: { type: 'global' | 'district' | 'unit' | 'ministry'; id?: string } = { type: 'global' },
  ) {
    const branchId = branch ? new Types.ObjectId(branch) : undefined;
    const end = endDate || new Date();
    const start = startDate || undefined;

    const scopeMemberIds = await this.resolveScopeMemberIds(scope);

    const [metrics, funnel, dataFlags] = await Promise.all([
      this.computeMetrics(branchId, end, start, scopeMemberIds),
      this.computeFunnel(branchId, end, start, scopeMemberIds),
      this.checkDataIntegrity(branchId, end, start, scopeMemberIds),
    ]);

    return { metrics, funnel, dataFlags, scope: scope.type };
  }

  private async resolveScopeMemberIds(
    scope: { type: string; id?: string },
  ): Promise<Types.ObjectId[] | undefined> {
    if (scope.type === 'global' || !scope.id) return undefined;

    if (scope.type === 'district' || scope.type === 'unit') {
      const group = await this.groupModel.findById(scope.id).select('members').lean();
      if (!group || !group.members?.length) return [];
      return group.members.map((m) => new Types.ObjectId(m.toString()));
    }

    if (scope.type === 'ministry') {
      const ministry = await this.groupModel.findById(scope.id).select('linkedUnits members').lean();
      if (!ministry) return [];
      const allMemberIds = [...(ministry.members || [])];
      if (ministry.linkedUnits?.length) {
        const units = await this.groupModel.find({ _id: { $in: ministry.linkedUnits } }).select('members').lean();
        for (const unit of units) {
          if (unit.members?.length) allMemberIds.push(...unit.members);
        }
      }
      const unique = [...new Set(allMemberIds.map((m) => m.toString()))];
      return unique.map((id) => new Types.ObjectId(id));
    }

    return undefined;
  }

  async verifyMemberInScope(
    memberId: string,
    scope: { type: string; id?: string },
  ): Promise<void> {
    const scopeIds = await this.resolveScopeMemberIds(scope);
    if (!scopeIds) return;
    const found = scopeIds.some((id) => id.toString() === memberId);
    if (!found) {
      throw new NotFoundException('Member not found in your scope');
    }
  }

  async findMinistryByDirector(userId: string) {
    return this.groupModel.findOne({
      type: GroupType.MINISTRY,
      ministryDirector: userId,
      isActive: true,
    }).select('_id name').lean();
  }

  private emptyMetrics() {
    return {
      totalActiveMembers: 0, avgSundayAttendance: 0, sundaysTracked: 0,
      firstTimerCount: 0, firstTimerConversionRate: 0, retentionRate: 0,
      districtParticipationRate: 0, unitParticipationRate: 0, servingRate: 0,
      newMembersThisMonth: 0, inactiveMembers: 0, leadershipPipelineRatio: 0,
      inTrainingCount: 0, lxlAndAboveCount: 0, growthRate: 0,
      avgWorkforceRating: 0, workforceRatingsCount: 0, attritionCount: 0,
      followUpRate: 0, regularAttendees: 0, exitReasons: [],
    };
  }

  // --- Attendance derivation helpers ---

  private async deriveAvgSundayAttendance(
    branchFilter: any,
    dateRange: any,
  ): Promise<{ avg: number; sundayCount: number; perSunday: { date: Date; count: number }[] }> {
    const perSunday = await this.attendanceModel.aggregate([
      {
        $match: {
          ...branchFilter,
          serviceType: { $in: SUNDAY_SERVICE_TYPES },
          status: { $in: [AttendanceStatus.PRESENT, AttendanceStatus.LATE] },
          serviceDate: dateRange,
        },
      },
      {
        $group: {
          _id: {
            date: { $dateToString: { format: '%Y-%m-%d', date: '$serviceDate' } },
            member: '$member',
          },
        },
      },
      { $group: { _id: '$_id.date', count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]);

    const sundayCount = perSunday.length;
    const total = perSunday.reduce((sum, s) => sum + s.count, 0);
    const avg = sundayCount > 0 ? Math.round(total / sundayCount) : 0;

    return {
      avg,
      sundayCount,
      perSunday: perSunday.map((s) => ({ date: new Date(s._id), count: s.count })),
    };
  }

  private async deriveTotalReach(branchFilter: any, dateRange: any): Promise<number> {
    return this.attendanceModel.countDocuments({
      ...branchFilter,
      status: { $in: [AttendanceStatus.PRESENT, AttendanceStatus.LATE] },
      serviceDate: dateRange,
    });
  }

  // --- Inactive members: not present in 1+ meeting/week for at least 4 of last 10 weeks ---

  private async computeInactiveCount(
    branchFilter: any,
    activeFilter: any,
    now: Date,
  ): Promise<number> {
    const tenWeeksAgo = new Date(now.getTime() - 10 * 7 * 86400000);
    const nowMs = now.getTime();

    // Count distinct weeks each member attended (week 0 = most recent, week 9 = oldest)
    const activeAttendees = await this.attendanceModel.aggregate([
      {
        $match: {
          ...branchFilter,
          serviceDate: { $gte: tenWeeksAgo, $lte: now },
          status: { $in: [AttendanceStatus.PRESENT, AttendanceStatus.LATE] },
        },
      },
      {
        $addFields: {
          weekIndex: {
            $floor: {
              $divide: [{ $subtract: [new Date(nowMs), '$serviceDate'] }, 7 * 86400000],
            },
          },
        },
      },
      { $group: { _id: { member: '$member', week: '$weekIndex' } } },
      { $group: { _id: '$_id.member', weeksPresent: { $sum: 1 } } },
      { $match: { weeksPresent: { $gte: 4 } } },
      { $count: 'activeCount' },
    ]);

    const membersAttending4Plus = activeAttendees[0]?.activeCount || 0;
    const totalActive = await this.memberModel.countDocuments(activeFilter);
    return totalActive - membersAttending4Plus;
  }

  // --- Workforce rating (unit leader monthly ratings) ---

  private async computeAvgWorkforceRating(
    branchFilter: any,
    now: Date,
    rangeStart?: Date,
  ): Promise<{ avg: number; ratingsCount: number }> {
    const filter: any = { ...branchFilter };

    if (rangeStart) {
      const startMonth = rangeStart.getMonth() + 1;
      const startYear = rangeStart.getFullYear();
      const endMonth = now.getMonth() + 1;
      const endYear = now.getFullYear();

      if (startYear === endYear) {
        filter.year = startYear;
        filter.month = { $gte: startMonth, $lte: endMonth };
      } else {
        filter.$or = [
          { year: startYear, month: { $gte: startMonth } },
          { year: { $gt: startYear, $lt: endYear } },
          { year: endYear, month: { $lte: endMonth } },
        ];
      }
    } else {
      filter.month = now.getMonth() + 1;
      filter.year = now.getFullYear();
    }

    const result = await this.workforceRatingModel.aggregate([
      { $match: filter },
      {
        $group: {
          _id: null,
          avg: { $avg: '$overallRating' },
          count: { $sum: 1 },
        },
      },
    ]);

    return {
      avg: Math.round((result[0]?.avg || 0) * 10) / 10,
      ratingsCount: result[0]?.count || 0,
    };
  }

  // --- Data integrity check ---

  async checkDataIntegrity(
    branchId: Types.ObjectId | undefined,
    now: Date,
    rangeStart?: Date,
    scopeMemberIds?: Types.ObjectId[],
  ) {
    const isScoped = !!scopeMemberIds;
    const branchOnly = branchId ? { branch: branchId } : {};
    const operationalIds = await this.getOperationalMemberIds(branchOnly);
    const attendanceFilter = isScoped
      ? { member: { $in: scopeMemberIds } }
      : operationalIds.length
        ? { ...branchOnly, member: { $nin: operationalIds } }
        : branchOnly;
    const attendanceWindow = rangeStart || new Date(now.getTime() - 28 * 86400000);
    const dateRange = rangeStart ? { $gte: rangeStart, $lte: now } : { $gte: attendanceWindow };

    const derived = await this.deriveAvgSundayAttendance(attendanceFilter, dateRange);

    const reports = await this.serviceReportModel
      .find({ ...branchOnly, date: dateRange })
      .select('date totalAttendance branch serviceTitle')
      .sort({ date: -1 })
      .limit(100)
      .lean();

    const reportsByDate = new Map<string, number>();
    for (const r of reports) {
      const key = new Date(r.date).toISOString().slice(0, 10);
      reportsByDate.set(key, (reportsByDate.get(key) || 0) + r.totalAttendance);
    }

    const mismatches: { date: string; derived: number; reported: number | null; difference: number }[] = [];

    for (const sunday of derived.perSunday) {
      const key = sunday.date.toISOString().slice(0, 10);
      const reported = reportsByDate.get(key) ?? null;

      if (reported === null) {
        mismatches.push({ date: key, derived: sunday.count, reported: null, difference: sunday.count });
      } else {
        const diff = Math.abs(sunday.count - reported);
        const threshold = Math.max(sunday.count, reported) * 0.1;
        if (diff > threshold && diff > 5) {
          mismatches.push({ date: key, derived: sunday.count, reported, difference: sunday.count - reported });
        }
      }
    }

    const sundayDates = new Set(derived.perSunday.map((s) => s.date.toISOString().slice(0, 10)));
    for (const [dateKey, reportedTotal] of reportsByDate) {
      if (!sundayDates.has(dateKey) && reportedTotal > 0) {
        mismatches.push({ date: dateKey, derived: 0, reported: reportedTotal, difference: -reportedTotal });
      }
    }

    mismatches.sort((a, b) => b.date.localeCompare(a.date));

    return {
      attendanceRecordsBased: true,
      sundaysWithRecords: derived.sundayCount,
      serviceReportsCount: reports.length,
      mismatches,
      hasMismatches: mismatches.length > 0,
    };
  }

  // --- Main metrics ---

  async computeMetrics(branchId: Types.ObjectId | undefined, now: Date, rangeStart?: Date, scopeMemberIds?: Types.ObjectId[]) {
    const periodStart = rangeStart || new Date(now.getFullYear(), now.getMonth(), 1);
    const attendanceWindow = rangeStart || new Date(now.getTime() - 28 * 86400000);

    if (scopeMemberIds && scopeMemberIds.length === 0) {
      return this.emptyMetrics();
    }

    const isScoped = !!scopeMemberIds;
    const branchOnly = branchId ? { branch: branchId } : {};
    const operationalIds = await this.getOperationalMemberIds(branchOnly);
    const attendanceFilter = isScoped
      ? { member: { $in: scopeMemberIds } }
      : operationalIds.length
        ? { ...branchOnly, member: { $nin: operationalIds } }
        : branchOnly;
    const memberFilter = isScoped ? { _id: { $in: scopeMemberIds } } : branchOnly;
    const activeFilter = {
      ...memberFilter,
      isActive: true,
      accountType: { $ne: 'operational' },
      membershipStatus: { $nin: [MembershipStatus.LEFT, MembershipStatus.RELOCATED] },
    };

    const dateRange = rangeStart ? { $gte: rangeStart, $lte: now } : { $gte: periodStart };
    const attendanceDateRange = rangeStart ? { $gte: rangeStart, $lte: now } : { $gte: attendanceWindow };

    const firstTimerPeriodFilter = isScoped
      ? { memberRecord: { $in: scopeMemberIds }, dateOfVisit: dateRange }
      : { ...branchOnly, dateOfVisit: dateRange };
    const presentStatuses = [AttendanceStatus.PRESENT, AttendanceStatus.LATE];

    const [
      totalActiveMembers,
      sundayAttendance,
      firstTimerStats,
      distinctAttendanceCounts,
      newMembersThisMonth,
      lxlAndAboveCount,
      inTraining,
      workforceRating,
      attritionCount,
    ] = await Promise.all([
      // 1. Total active members
      this.memberModel.countDocuments(activeFilter),

      // 2. Average Sunday attendance from actual records
      this.deriveAvgSundayAttendance(attendanceFilter, attendanceDateRange),

      // 3+4+13. First-timer counts in a single aggregation (total, converted, followed-up)
      this.firstTimerModel.aggregate([
        { $match: firstTimerPeriodFilter },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            converted: { $sum: { $cond: ['$converted', 1, 0] } },
            followedUp: { $sum: { $cond: [{ $gte: ['$followUpCount', 1] }, 1, 0] } },
          },
        },
      ]).then((r) => r[0] || { total: 0, converted: 0, followedUp: 0 }),

      // 5+7a+7b. Distinct member attendance counts in a single aggregation
      this.attendanceModel.aggregate([
        {
          $match: {
            ...attendanceFilter,
            serviceDate: dateRange,
          },
        },
        {
          $group: {
            _id: '$member',
            hadPresent: {
              $max: {
                $cond: [{ $in: ['$status', presentStatuses] }, 1, 0],
              },
            },
            hadDistrictPresent: {
              $max: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$serviceType', ServiceType.DISTRICT_MEETING] },
                      { $in: ['$status', presentStatuses] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            hadUnitPresent: {
              $max: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$serviceType', ServiceType.UNIT_MEETING] },
                      { $in: ['$status', presentStatuses] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            count: { $sum: 1 },
          },
        },
        {
          $group: {
            _id: null,
            attendedInPeriod: { $sum: '$hadPresent' },
            districtMeetingAttendees: { $sum: '$hadDistrictPresent' },
            unitMeetingAttendees: { $sum: '$hadUnitPresent' },
            regularAttendees: { $sum: { $cond: [{ $gte: ['$count', 4] }, 1, 0] } },
          },
        },
      ]).then((r) => r[0] || { attendedInPeriod: 0, districtMeetingAttendees: 0, unitMeetingAttendees: 0, regularAttendees: 0 }),

      // 6. New members in period
      this.memberModel.countDocuments({ ...activeFilter, dateJoined: dateRange }),

      // 9. LXL and above (leadership count)
      this.memberModel.countDocuments({
        ...activeFilter,
        membershipStatus: { $in: LEADER_STATUSES },
      }),

      // 10. Currently in training
      this.traineeModel.countDocuments({
        ...(isScoped ? { member: { $in: scopeMemberIds } } : branchOnly),
        status: { $in: [WorkersTrainingStatus.REGISTERED, WorkersTrainingStatus.IN_PROGRESS] },
      }),

      // 11. Average workforce rating from unit leader monthly ratings
      this.computeAvgWorkforceRating(isScoped ? { member: { $in: scopeMemberIds } } : branchOnly, now, rangeStart),

      // 12. Attrition in period
      this.memberModel.countDocuments({
        ...memberFilter,
        membershipStatus: { $in: [MembershipStatus.LEFT, MembershipStatus.RELOCATED] },
        exitDate: dateRange,
      }),
    ]);

    const firstTimerCount = firstTimerStats.total;
    const firstTimerConverted = firstTimerStats.converted;
    const firstTimerTotal = firstTimerStats.total;
    const followedUp = firstTimerStats.followedUp;
    const totalFirstTimersMonth = firstTimerStats.total;
    const attendedInPeriod = distinctAttendanceCounts.attendedInPeriod;
    const districtMeetingAttendees = distinctAttendanceCounts.districtMeetingAttendees;
    const unitMeetingAttendees = distinctAttendanceCounts.unitMeetingAttendees;
    const unitServiceAttendees = unitMeetingAttendees;

    // Inactive: not present 1+ meeting/week for at least 4 of the last 10 weeks
    const inactiveMembers = await this.computeInactiveCount(attendanceFilter, activeFilter, now);

    const firstTimerConversionRate =
      firstTimerTotal > 0 ? Math.round((firstTimerConverted / firstTimerTotal) * 1000) / 10 : 0;

    const retentionRate =
      totalActiveMembers > 0 ? Math.round((attendedInPeriod / totalActiveMembers) * 1000) / 10 : 0;

    const districtParticipationRate =
      totalActiveMembers > 0 ? Math.round((districtMeetingAttendees / totalActiveMembers) * 1000) / 10 : 0;

    const unitParticipationRate =
      totalActiveMembers > 0 ? Math.round((unitMeetingAttendees / totalActiveMembers) * 1000) / 10 : 0;

    const servingRate =
      totalActiveMembers > 0 ? Math.round((unitServiceAttendees / totalActiveMembers) * 1000) / 10 : 0;

    // Leadership pipeline: workforce (serving members) to leaders ratio
    const membersInUnits = await this.memberModel.countDocuments({ ...activeFilter, unit: { $ne: null } });
    const leadershipPipelineRatio =
      lxlAndAboveCount > 0 ? Math.round((membersInUnits / lxlAndAboveCount) * 10) / 10 : 0;

    const estimatedPrevTotal = totalActiveMembers - newMembersThisMonth + attritionCount;
    const growthRate =
      estimatedPrevTotal > 0
        ? Math.round(((totalActiveMembers - estimatedPrevTotal) / estimatedPrevTotal) * 1000) / 10
        : 0;

    const followUpRate =
      totalFirstTimersMonth > 0 ? Math.round((followedUp / totalFirstTimersMonth) * 1000) / 10 : 0;

    const regularAttendees = distinctAttendanceCounts.regularAttendees;

    const exitReasons = await this.memberModel.aggregate([
      {
        $match: {
          ...memberFilter,
          membershipStatus: { $in: [MembershipStatus.LEFT, MembershipStatus.RELOCATED] },
          exitDate: dateRange,
        },
      },
      { $group: { _id: { $ifNull: ['$exitReason', 'Not specified'] }, count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]).then((r) => r.map((item) => ({ reason: item._id, count: item.count })));

    return {
      totalActiveMembers,
      avgSundayAttendance: sundayAttendance.avg,
      sundaysTracked: sundayAttendance.sundayCount,
      firstTimerCount,
      firstTimerConversionRate,
      retentionRate,
      districtParticipationRate,
      unitParticipationRate,
      servingRate,
      newMembersThisMonth,
      inactiveMembers,
      leadershipPipelineRatio,
      inTrainingCount: inTraining,
      lxlAndAboveCount,
      growthRate,
      avgWorkforceRating: workforceRating.avg,
      workforceRatingsCount: workforceRating.ratingsCount,
      attritionCount,
      followUpRate,
      regularAttendees,
      exitReasons,
    };
  }

  // --- Funnel ---

  async computeFunnel(branchId: Types.ObjectId | undefined, now: Date, rangeStart?: Date, scopeMemberIds?: Types.ObjectId[]) {
    const periodStart = rangeStart || new Date(now.getTime() - 90 * 86400000);
    const dateRange = rangeStart ? { $gte: rangeStart, $lte: now } : { $gte: periodStart };

    if (scopeMemberIds && scopeMemberIds.length === 0) {
      return { reach: 0, visit: 0, connect: 0, belong: 0, grow: 0, serve: 0, lead: 0, multiply: 0 };
    }

    const isScoped = !!scopeMemberIds;
    const branchOnly = branchId ? { branch: branchId } : {};
    const operationalIds = await this.getOperationalMemberIds(branchOnly);
    const attendanceFilter = isScoped
      ? { member: { $in: scopeMemberIds } }
      : operationalIds.length
        ? { ...branchOnly, member: { $nin: operationalIds } }
        : branchOnly;
    const memberFilter = isScoped ? { _id: { $in: scopeMemberIds } } : branchOnly;
    const activeFilter = {
      ...memberFilter,
      isActive: true,
      accountType: { $ne: 'operational' },
      membershipStatus: { $nin: [MembershipStatus.LEFT, MembershipStatus.RELOCATED] },
    };

    const [reachCount, visitCount, memberCounts] = await Promise.all([
      this.deriveTotalReach(attendanceFilter, dateRange),
      isScoped
        ? this.firstTimerModel.countDocuments({ memberRecord: { $in: scopeMemberIds }, dateOfVisit: dateRange })
        : this.firstTimerModel.countDocuments({ ...branchOnly, dateOfVisit: dateRange }),
      this.memberModel.aggregate([
        { $match: activeFilter },
        {
          $group: {
            _id: null,
            connect: { $sum: 1 },
            belong: { $sum: { $cond: [{ $ne: ['$district', null] }, 1, 0] } },
            grow: { $sum: { $cond: [{ $eq: ['$spiritualJourney.foundationClass.completed', true] }, 1, 0] } },
            serve: { $sum: { $cond: [{ $ne: ['$unit', null] }, 1, 0] } },
            lead: { $sum: { $cond: [{ $in: ['$membershipStatus', LEADER_STATUSES] }, 1, 0] } },
          },
        },
      ]).then((r) => r[0] || { connect: 0, belong: 0, grow: 0, serve: 0, lead: 0 }),
    ]);

    return {
      reach: reachCount,
      visit: visitCount,
      connect: memberCounts.connect,
      belong: memberCounts.belong,
      grow: memberCounts.grow,
      serve: memberCounts.serve,
      lead: memberCounts.lead,
      multiply: 0,
    };
  }

  // --- District view (Anthony Campus only for now) ---

  async getDistrictView(districtId: string) {
    const district = await this.groupModel.findById(districtId).lean();
    if (!district) throw new NotFoundException('District not found');

    const memberIds = (district.members || []).map((m) => new Types.ObjectId(m.toString()));
    if (memberIds.length === 0) {
      return {
        district: { id: districtId, name: district.name },
        memberCount: 0,
        metrics: null,
      };
    }

    const now = new Date();
    const tenWeeksAgo = new Date(now.getTime() - 10 * 7 * 86400000);
    const days90Ago = new Date(now.getTime() - 90 * 86400000);

    const memberFilter = { _id: { $in: memberIds }, isActive: true };

    const [
      totalMembers,
      attendedLast90,
      withUnit,
      avgRating,
      firstTimersConverted,
      inactiveInDistrict,
    ] = await Promise.all([
      this.memberModel.countDocuments(memberFilter),

      this.attendanceModel
        .distinct('member', { member: { $in: memberIds }, serviceDate: { $gte: days90Ago } })
        .then((ids) => ids.length),

      this.memberModel.countDocuments({ ...memberFilter, unit: { $ne: null } }),

      this.workforceRatingModel.aggregate([
        {
          $match: {
            member: { $in: memberIds },
            month: now.getMonth() + 1,
            year: now.getFullYear(),
          },
        },
        { $group: { _id: null, avg: { $avg: '$overallRating' } } },
      ]).then((r) => Math.round((r[0]?.avg || 0) * 10) / 10),

      this.firstTimerModel.countDocuments({
        branch: district.branch,
        converted: true,
        memberRecord: { $in: memberIds },
      }),

      // Inactive: same 4-of-10-weeks rule scoped to these members
      this.attendanceModel.aggregate([
        {
          $match: {
            member: { $in: memberIds },
            serviceDate: { $gte: tenWeeksAgo, $lte: now },
            status: { $in: [AttendanceStatus.PRESENT, AttendanceStatus.LATE] },
          },
        },
        {
          $addFields: {
            weekIndex: { $floor: { $divide: [{ $subtract: [now, '$serviceDate'] }, 7 * 86400000] } },
          },
        },
        { $group: { _id: { member: '$member', week: '$weekIndex' } } },
        { $group: { _id: '$_id.member', weeksPresent: { $sum: 1 } } },
        { $match: { weeksPresent: { $gte: 4 } } },
        { $count: 'activeCount' },
      ]).then(async (r) => {
        const active = r[0]?.activeCount || 0;
        const total = await this.memberModel.countDocuments(memberFilter);
        return total - active;
      }),
    ]);

    return {
      district: { id: districtId, name: district.name },
      memberCount: totalMembers,
      metrics: {
        retentionRate: totalMembers > 0
          ? Math.round((attendedLast90 / totalMembers) * 1000) / 10
          : 0,
        inactiveCount: inactiveInDistrict,
        servingRate: totalMembers > 0
          ? Math.round((withUnit / totalMembers) * 1000) / 10
          : 0,
        avgWorkforceRating: avgRating,
        conversionsFromFirstTimers: firstTimersConverted,
      },
    };
  }

  // --- Unit view ---

  async getUnitView(unitId: string) {
    const unit = await this.groupModel.findById(unitId).lean();
    if (!unit) throw new NotFoundException('Unit not found');

    const memberIds = (unit.members || []).map((m) => new Types.ObjectId(m.toString()));
    const now = new Date();
    const days90Ago = new Date(now.getTime() - 90 * 86400000);

    const [totalMembers, activeInPeriod, avgRating] = await Promise.all([
      memberIds.length,
      this.attendanceModel
        .distinct('member', { member: { $in: memberIds }, serviceDate: { $gte: days90Ago } })
        .then((ids) => ids.length),
      this.workforceRatingModel.aggregate([
        {
          $match: {
            member: { $in: memberIds },
            month: now.getMonth() + 1,
            year: now.getFullYear(),
          },
        },
        { $group: { _id: null, avg: { $avg: '$overallRating' } } },
      ]).then((r) => Math.round((r[0]?.avg || 0) * 10) / 10),
    ]);

    return {
      unit: { id: unitId, name: unit.name, type: unit.type },
      memberCount: totalMembers,
      metrics: {
        activeRate: totalMembers > 0
          ? Math.round((activeInPeriod / totalMembers) * 1000) / 10
          : 0,
        avgWorkforceRating: avgRating,
      },
    };
  }

  // --- Member journey ---

  async getMemberJourney(memberId: string) {
    const member = await this.memberModel
      .findById(memberId)
      .select(
        'firstName lastName membershipStatus district unit dateJoined engagement spiritualJourney exitDate exitReason previousStatus',
      )
      .populate('district', 'name')
      .populate('unit', 'name')
      .exec();

    if (!member) throw new NotFoundException('Member not found');

    const now = new Date();
    const days90Ago = new Date(now.getTime() - 90 * 86400000);

    const [attendanceCount, isInTraining, firstTimerRecord, latestRating] = await Promise.all([
      this.attendanceModel.countDocuments({
        member: new Types.ObjectId(memberId),
        serviceDate: { $gte: days90Ago },
      }),
      this.traineeModel.findOne({
        member: new Types.ObjectId(memberId),
        status: { $in: [WorkersTrainingStatus.REGISTERED, WorkersTrainingStatus.IN_PROGRESS] },
      }).lean(),
      this.firstTimerModel
        .findOne({ memberRecord: new Types.ObjectId(memberId) })
        .select('dateOfVisit conversionDate followUpCount')
        .lean(),
      this.workforceRatingModel
        .findOne({ member: new Types.ObjectId(memberId) })
        .sort({ year: -1, month: -1 })
        .select('month year overallRating commitment character competence')
        .lean(),
    ]);

    const stage = this.assignFunnelStage(member, attendanceCount, isInTraining);

    return {
      member: {
        id: memberId,
        name: `${member.firstName} ${member.lastName}`,
        status: member.membershipStatus,
        dateJoined: member.dateJoined,
      },
      funnelStage: stage,
      engagement: member.engagement,
      spiritualJourney: member.spiritualJourney,
      attendance90Days: attendanceCount,
      inTraining: !!isInTraining,
      district: member.district,
      unit: member.unit,
      latestWorkforceRating: latestRating,
      firstTimerOrigin: firstTimerRecord
        ? {
            visitDate: firstTimerRecord.dateOfVisit,
            conversionDate: firstTimerRecord.conversionDate,
            followUps: firstTimerRecord.followUpCount,
          }
        : null,
    };
  }

  private assignFunnelStage(
    member: MemberDocument,
    attendanceCount: number,
    inTraining: any,
  ): FunnelStage {
    const status = member.membershipStatus;

    if (LEADER_STATUSES.includes(status as MembershipStatus)) return FunnelStage.LEAD;
    if (member.unit) return FunnelStage.SERVE;
    if (
      member.spiritualJourney?.foundationClass?.completed ||
      member.spiritualJourney?.baptismClass?.completed ||
      inTraining
    )
      return FunnelStage.GROW;
    if (member.district) return FunnelStage.BELONG;
    return FunnelStage.CONNECT;
  }

  // --- Directorate view ---

  async getDirectorateView(directorateGroupId: string) {
    const directorateGroup = await this.groupModel.findById(directorateGroupId).lean();
    if (!directorateGroup) throw new NotFoundException('Directorate group not found');

    const districts = await this.groupModel
      .find({
        branch: directorateGroup.branch,
        type: GroupType.DISTRICT,
        isActive: true,
      })
      .select('_id name members branch')
      .limit(100)
      .lean();

    const districtViews = await Promise.all(
      districts.map((d) => this.getDistrictView((d as any)._id.toString())),
    );

    const totalMembers = districtViews.reduce((sum, d) => sum + d.memberCount, 0);

    return {
      directorate: { id: directorateGroupId, name: directorateGroup.name },
      totalMembers,
      districtCount: districts.length,
      districts: districtViews,
    };
  }
}

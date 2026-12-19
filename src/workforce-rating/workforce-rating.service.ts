import {
  Injectable,
  ForbiddenException,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  WorkforceRating,
  WorkforceRatingDocument,
} from './schemas/workforce-rating.schema';
import { Group } from '../groups/schemas/group.schema';
import { Member } from '../members/schemas/member.schema';
import { ServiceAttendance } from '../service-attendance/schemas/service-attendance.schema';
import { CreateWorkforceRatingDto, BulkRateDto } from './dto/create-workforce-rating.dto';

@Injectable()
export class WorkforceRatingService {
  constructor(
    @InjectModel(WorkforceRating.name)
    private ratingModel: Model<WorkforceRatingDocument>,
    @InjectModel(Group.name) private groupModel: Model<any>,
    @InjectModel(Member.name) private memberModel: Model<any>,
    @InjectModel(ServiceAttendance.name)
    private attendanceModel: Model<any>,
  ) {}

  async getMyGroups(memberId: string) {
    const oid = new Types.ObjectId(memberId);
    const groups = await this.groupModel
      .find({
        $or: [
          { unitHead: oid },
          { assistantUnitHead: oid },
          { districtPastor: oid },
          { ministryDirector: oid },
        ],
        isActive: true,
      })
      .select('_id name type branch linkedUnits members currentMemberCount')
      .populate('branch', '_id name')
      .limit(50)
      .lean();

    // For ministry groups, populate linkedUnits with unit details
    for (const g of groups) {
      if (
        (g.type === 'ministry' || g.type === 'committee') &&
        g.linkedUnits?.length
      ) {
        const unitIds = g.linkedUnits.map(
          (id) => new Types.ObjectId(String(id)),
        );
        g.linkedUnits = await this.groupModel
          .find({ _id: { $in: unitIds }, isActive: true })
          .select('_id name type members currentMemberCount unitHead')
          .populate('unitHead', '_id firstName lastName')
          .lean();
      }
    }

    return groups;
  }

  private async assertLeaderOf(memberId: string, groupId: string) {
    const oid = new Types.ObjectId(memberId);
    const gid = new Types.ObjectId(groupId);
    const group = await this.groupModel
      .findOne({
        _id: gid,
        isActive: true,
        $or: [
          { unitHead: oid },
          { assistantUnitHead: oid },
          { districtPastor: oid },
          { ministryDirector: oid },
        ],
      })
      .lean();
    if (!group) {
      throw new ForbiddenException('You are not a leader of this group');
    }
    return group;
  }

  async getGroupMembers(
    memberId: string,
    groupId: string,
    month: number,
    year: number,
  ) {
    const group = await this.assertLeaderOf(memberId, groupId);
    const memberIds: Types.ObjectId[] = (group as any).members || [];

    const members = await this.memberModel
      .find({ _id: { $in: memberIds } })
      .select('_id firstName lastName email profilePicture membershipStatus')
      .limit(5000)
      .lean();

    const gid = new Types.ObjectId(groupId);

    // Fetch existing ratings for this month/year
    const ratings = await this.ratingModel
      .find({ group: gid, month, year })
      .limit(5000)
      .lean();
    const ratingMap = new Map(
      ratings.map((r) => [r.member.toString(), r]),
    );

    // Compute active/inactive status for each member
    const activityMap = await this.computeActivityStatus(
      memberIds.map((m) => m.toString()),
      groupId,
    );

    return members.map((m) => {
      const mid = (m as any)._id.toString();
      const rating = ratingMap.get(mid);
      const activity = activityMap.get(mid) ?? {
        isActive: true,
        weeksPresent: 0,
        weeksExpected: 0,
      };
      return {
        _id: m._id,
        firstName: m.firstName,
        lastName: m.lastName,
        email: m.email,
        profilePicture: m.profilePicture,
        membershipStatus: m.membershipStatus,
        isActive: activity.isActive,
        weeksPresent: activity.weeksPresent,
        weeksExpected: activity.weeksExpected,
        rating: rating
          ? {
              _id: rating._id,
              commitment: rating.commitment,
              character: rating.character,
              competence: rating.competence,
              overallRating: rating.overallRating,
              commitmentNote: rating.commitmentNote,
              characterNote: rating.characterNote,
              competenceNote: rating.competenceNote,
              notes: rating.notes,
            }
          : null,
      };
    });
  }

  /**
   * Computes active/inactive for a set of members in a group.
   * Inactive = present in fewer than 4 of the last 10 weeks that had group meetings.
   * "Present in a week" = at least one present/late record that week.
   */
  async computeActivityStatus(
    memberIds: string[],
    groupId: string,
  ): Promise<Map<string, { isActive: boolean; weeksPresent: number; weeksExpected: number }>> {
    const gid = new Types.ObjectId(groupId);

    // Find distinct meeting dates for this group in the last ~12 weeks
    const twelveWeeksAgo = new Date();
    twelveWeeksAgo.setDate(twelveWeeksAgo.getDate() - 84);

    const meetingDates: any[] = await this.attendanceModel
      .aggregate([
        {
          $match: {
            group: gid,
            serviceDate: { $gte: twelveWeeksAgo },
            serviceType: { $in: ['district_meeting', 'unit_meeting'] },
          },
        },
        { $group: { _id: '$serviceDate' } },
        { $sort: { _id: -1 } },
      ]);

    if (meetingDates.length === 0) {
      return new Map(
        memberIds.map((id) => [id, { isActive: true, weeksPresent: 0, weeksExpected: 0 }]),
      );
    }

    // Group meeting dates into ISO weeks, take the last 10
    const weekSet = new Map<string, Date[]>();
    for (const row of meetingDates) {
      const d = new Date(row._id);
      const weekKey = this.isoWeekKey(d);
      if (!weekSet.has(weekKey)) weekSet.set(weekKey, []);
      weekSet.get(weekKey)!.push(d);
    }

    const sortedWeeks = [...weekSet.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 10);

    const totalExpectedWeeks = sortedWeeks.length;
    if (totalExpectedWeeks === 0) {
      return new Map(
        memberIds.map((id) => [id, { isActive: true, weeksPresent: 0, weeksExpected: 0 }]),
      );
    }

    // For each member, count how many of those weeks they were present/late
    const allDates = sortedWeeks.flatMap(([, dates]) => dates);
    const earliestDate = new Date(
      Math.min(...allDates.map((d) => d.getTime())),
    );

    const memberOids = memberIds.map((id) => new Types.ObjectId(id));

    const presenceRecords = await this.attendanceModel
      .find({
        group: gid,
        member: { $in: memberOids },
        serviceDate: { $gte: earliestDate },
        serviceType: { $in: ['district_meeting', 'unit_meeting'] },
        status: { $in: ['present', 'late'] },
      })
      .select('member serviceDate')
      .limit(50000)
      .lean();

    // Build member → set of weeks present
    const memberWeeks = new Map<string, Set<string>>();
    for (const rec of presenceRecords) {
      const mid = rec.member.toString();
      if (!memberWeeks.has(mid)) memberWeeks.set(mid, new Set());
      memberWeeks.get(mid)!.add(this.isoWeekKey(new Date(rec.serviceDate)));
    }

    const threshold = 4;
    const result = new Map<string, { isActive: boolean; weeksPresent: number; weeksExpected: number }>();
    for (const mid of memberIds) {
      const weeksPresent = memberWeeks.get(mid)?.size ?? 0;
      result.set(mid, {
        isActive: weeksPresent >= threshold,
        weeksPresent,
        weeksExpected: totalExpectedWeeks,
      });
    }

    return result;
  }

  private isoWeekKey(d: Date): string {
    const jan4 = new Date(d.getFullYear(), 0, 4);
    const dayOfYear =
      Math.floor(
        (d.getTime() - new Date(d.getFullYear(), 0, 1).getTime()) / 86400000,
      ) + 1;
    const weekday = d.getDay() || 7;
    const weekNum = Math.ceil((dayOfYear - weekday + 10) / 7);
    return `${d.getFullYear()}-W${String(weekNum).padStart(2, '0')}`;
  }

  async rateMemeber(leaderId: string, dto: CreateWorkforceRatingDto) {
    await this.assertLeaderOf(leaderId, dto.groupId);

    // Verify member belongs to the group
    const group = await this.groupModel
      .findById(dto.groupId)
      .select('members branch')
      .lean();
    const memberInGroup = (group as any).members?.some(
      (m: Types.ObjectId) => m.toString() === dto.memberId,
    );
    if (!memberInGroup) {
      throw new BadRequestException('Member does not belong to this group');
    }

    const overallRating = +(
      (dto.commitment + dto.character + dto.competence) /
      3
    ).toFixed(1);

    const existing = await this.ratingModel.findOne({
      member: new Types.ObjectId(dto.memberId),
      group: new Types.ObjectId(dto.groupId),
      month: dto.month,
      year: dto.year,
    });

    if (existing) {
      existing.commitment = dto.commitment;
      existing.character = dto.character;
      existing.competence = dto.competence;
      existing.overallRating = overallRating;
      existing.commitmentNote = dto.commitmentNote;
      existing.characterNote = dto.characterNote;
      existing.competenceNote = dto.competenceNote;
      existing.notes = dto.notes;
      existing.ratedBy = new Types.ObjectId(leaderId);
      return existing.save();
    }

    return this.ratingModel.create({
      member: new Types.ObjectId(dto.memberId),
      ratedBy: new Types.ObjectId(leaderId),
      group: new Types.ObjectId(dto.groupId),
      branch: (group as any).branch,
      month: dto.month,
      year: dto.year,
      commitment: dto.commitment,
      character: dto.character,
      competence: dto.competence,
      overallRating,
      commitmentNote: dto.commitmentNote,
      characterNote: dto.characterNote,
      competenceNote: dto.competenceNote,
      notes: dto.notes,
    });
  }

  async bulkRate(leaderId: string, dto: BulkRateDto) {
    await this.assertLeaderOf(leaderId, dto.groupId);

    const group = await this.groupModel
      .findById(dto.groupId)
      .select('members branch')
      .lean();
    const memberSet = new Set(
      ((group as any).members || []).map((m: Types.ObjectId) => m.toString()),
    );

    const results: any[] = [];
    for (const r of dto.ratings) {
      if (!memberSet.has(r.memberId)) continue;

      const overallRating = +(
        (r.commitment + r.character + r.competence) /
        3
      ).toFixed(1);

      const updated = await this.ratingModel.findOneAndUpdate(
        {
          member: new Types.ObjectId(r.memberId),
          group: new Types.ObjectId(dto.groupId),
          month: dto.month,
          year: dto.year,
        },
        {
          $set: {
            commitment: r.commitment,
            character: r.character,
            competence: r.competence,
            overallRating,
            commitmentNote: r.commitmentNote,
            characterNote: r.characterNote,
            competenceNote: r.competenceNote,
            notes: r.notes,
            ratedBy: new Types.ObjectId(leaderId),
            branch: (group as any).branch,
          },
        },
        { upsert: true, new: true },
      );
      results.push(updated);
    }

    return { rated: results.length };
  }

  async getGroupRatingHistory(
    memberId: string,
    groupId: string,
    months = 6,
  ) {
    await this.assertLeaderOf(memberId, groupId);

    const gid = new Types.ObjectId(groupId);
    const now = new Date();
    const startMonth = now.getMonth() + 1;
    const startYear = now.getFullYear();

    // Build list of month/year pairs going back
    const periods: { month: number; year: number }[] = [];
    let m = startMonth;
    let y = startYear;
    for (let i = 0; i < months; i++) {
      periods.push({ month: m, year: y });
      m--;
      if (m < 1) {
        m = 12;
        y--;
      }
    }

    const ratings = await this.ratingModel
      .find({
        group: gid,
        $or: periods.map((p) => ({ month: p.month, year: p.year })),
      })
      .limit(10000)
      .lean();

    // Aggregate per period
    return periods.map((p) => {
      const periodRatings = ratings.filter(
        (r) => r.month === p.month && r.year === p.year,
      );
      const count = periodRatings.length;
      const avg = (field: string) =>
        count
          ? +(
              periodRatings.reduce((s, r) => s + (r as any)[field], 0) / count
            ).toFixed(1)
          : null;
      return {
        month: p.month,
        year: p.year,
        totalRated: count,
        avgCommitment: avg('commitment'),
        avgCharacter: avg('character'),
        avgCompetence: avg('competence'),
        avgOverall: avg('overallRating'),
      };
    });
  }

  // Admin: overview across all groups
  async getAdminOverview(branch?: string) {
    const match: any = { isActive: true };
    if (branch) match.branch = new Types.ObjectId(branch);

    const now = new Date();
    const month = now.getMonth() + 1;
    const year = now.getFullYear();

    const groups = await this.groupModel
      .find(match)
      .select('_id name type branch currentMemberCount unitHead districtPastor')
      .populate('unitHead', 'firstName lastName')
      .populate('districtPastor', 'firstName lastName')
      .populate('branch', '_id name')
      .limit(1000)
      .lean();

    const groupIds = groups.map((g) => g._id);
    const allRatings = await this.ratingModel
      .find({
        group: { $in: groupIds },
        month,
        year,
      })
      .limit(10000)
      .lean();

    const ratingsByGroup = new Map<string, any[]>();
    for (const r of allRatings) {
      const gid = r.group.toString();
      if (!ratingsByGroup.has(gid)) ratingsByGroup.set(gid, []);
      ratingsByGroup.get(gid)!.push(r);
    }

    return groups.map((g) => {
      const gRatings = ratingsByGroup.get((g as any)._id.toString()) || [];
      const count = gRatings.length;
      const avg = (field: string) =>
        count
          ? +(gRatings.reduce((s, r) => s + r[field], 0) / count).toFixed(1)
          : null;
      return {
        _id: g._id,
        name: g.name,
        type: g.type,
        branch: g.branch,
        memberCount: g.currentMemberCount || 0,
        leader: g.unitHead || g.districtPastor || null,
        currentMonth: { month, year },
        totalRated: count,
        avgCommitment: avg('commitment'),
        avgCharacter: avg('character'),
        avgCompetence: avg('competence'),
        avgOverall: avg('overallRating'),
      };
    });
  }

  async getMemberRatingHistory(memberId: string, groupId?: string) {
    const filter: any = { member: new Types.ObjectId(memberId) };
    if (groupId) filter.group = new Types.ObjectId(groupId);

    return this.ratingModel
      .find(filter)
      .sort({ year: -1, month: -1 })
      .limit(100)
      .populate('ratedBy', 'firstName lastName')
      .populate('group', 'name type')
      .lean();
  }
}

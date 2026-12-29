import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, FilterQuery, Types } from 'mongoose';
import { Cohort, CohortDocument } from './schemas/cohort.schema';
import {
  WorkerTrainee,
  WorkerTraineeDocument,
} from './schemas/worker-trainee.schema';
import { CreateCohortDto, UpdateCohortDto } from './dto/create-cohort.dto';
import { CohortQueryDto } from './dto/cohort-query.dto';
import { CohortStatus } from '../common/enums/workers-training.enum';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuditAction, AuditEntity } from '../common/enums/audit-action.enum';

@Injectable()
export class CohortService {
  constructor(
    @InjectModel(Cohort.name) private cohortModel: Model<CohortDocument>,
    @InjectModel(WorkerTrainee.name) private traineeModel: Model<WorkerTraineeDocument>,
    private auditLogsService: AuditLogsService,
  ) {}

  async create(dto: CreateCohortDto, createdBy: any): Promise<Cohort> {
    if (await this.cohortModel.exists({ code: dto.code })) {
      throw new BadRequestException('Cohort code already exists');
    }
    if (dto.startDate >= dto.endDate) {
      throw new BadRequestException('Start date must be before end date');
    }
    if (dto.registrationStartDate && dto.registrationEndDate && dto.registrationStartDate >= dto.registrationEndDate) {
      throw new BadRequestException('Registration start must be before end');
    }

    const cohort = await new this.cohortModel({ ...dto, createdBy: createdBy._id }).save();

    await this.auditLogsService.logAction(
      AuditAction.CREATE, AuditEntity.SYSTEM, cohort._id.toString(), createdBy,
      { description: `Created cohort: ${cohort.name} (${cohort.code})`, newValues: cohort.toObject(), severity: 'medium' },
    );
    return cohort;
  }

  async findAll(query: CohortQueryDto) {
    const { page = 1, limit = 25, sortBy = 'startDate', sortOrder = 'desc', search, type, status, startDateFrom, startDateTo } = query;
    const filter: FilterQuery<CohortDocument> = { isActive: true };

    if (type) filter.type = type;
    if (status) filter.status = status;
    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: 'i' } },
        { code: { $regex: search, $options: 'i' } },
      ];
    }
    if (startDateFrom || startDateTo) {
      filter.startDate = {};
      if (startDateFrom) filter.startDate.$gte = new Date(startDateFrom);
      if (startDateTo) filter.startDate.$lte = new Date(startDateTo);
    }

    const cappedLimit = Math.min(limit, 100);
    const [cohorts, total] = await Promise.all([
      this.cohortModel
        .find(filter)
        .populate('facilitators', 'firstName lastName')
        .populate('coordinator', 'firstName lastName')
        .sort({ [sortBy]: sortOrder === 'desc' ? -1 : 1 })
        .skip((page - 1) * cappedLimit)
        .limit(cappedLimit)
        .lean(),
      this.cohortModel.countDocuments(filter),
    ]);

    return {
      data: cohorts,
      pagination: { page, limit: cappedLimit, pages: Math.ceil(total / cappedLimit), total },
    };
  }

  async findOne(id: string): Promise<Cohort> {
    const cohort = await this.cohortModel
      .findById(id)
      .populate('facilitators', 'firstName lastName email')
      .populate('coordinator', 'firstName lastName email')
      .populate('supervisor', 'firstName lastName email')
      .populate('createdBy', 'firstName lastName')
      .lean();
    if (!cohort) throw new NotFoundException('Cohort not found');
    return cohort as any;
  }

  async update(id: string, dto: UpdateCohortDto, updatedBy: any): Promise<Cohort> {
    const cohort = await this.cohortModel.findById(id).lean();
    if (!cohort) throw new NotFoundException('Cohort not found');

    if (dto.code && dto.code !== cohort.code) {
      if (await this.cohortModel.exists({ code: dto.code, _id: { $ne: id } })) {
        throw new BadRequestException('Cohort code already exists');
      }
    }

    const startDate = dto.startDate || cohort.startDate;
    const endDate = dto.endDate || cohort.endDate;
    if (startDate >= endDate) throw new BadRequestException('Start date must be before end date');

    const oldValues = cohort.toObject();
    Object.assign(cohort, dto, { updatedBy: updatedBy._id });
    const saved = await cohort.save();

    await this.auditLogsService.logAction(
      AuditAction.UPDATE, AuditEntity.SYSTEM, saved._id.toString(), updatedBy,
      { description: `Updated cohort: ${saved.name}`, oldValues, newValues: saved.toObject(), severity: 'medium' },
    );
    return saved;
  }

  async updateStatus(id: string, status: CohortStatus, updatedBy: any): Promise<Cohort> {
    const cohort = await this.cohortModel.findById(id).lean();
    if (!cohort) throw new NotFoundException('Cohort not found');

    const oldStatus = cohort.status;
    cohort.status = status;
    cohort.updatedBy = updatedBy._id;
    const saved = await cohort.save();

    await this.auditLogsService.logAction(
      AuditAction.UPDATE, AuditEntity.SYSTEM, saved._id.toString(), updatedBy,
      { description: `Cohort status ${oldStatus} → ${status}: ${saved.name}`, oldValues: { status: oldStatus }, newValues: { status }, severity: 'medium' },
    );
    return saved;
  }

  async remove(id: string, deletedBy: any): Promise<void> {
    const cohort = await this.cohortModel.findById(id).lean();
    if (!cohort) throw new NotFoundException('Cohort not found');

    cohort.isActive = false;
    cohort.updatedBy = deletedBy._id;
    await cohort.save();

    await this.auditLogsService.logAction(
      AuditAction.DELETE, AuditEntity.SYSTEM, cohort._id.toString(), deletedBy,
      { description: `Deleted cohort: ${cohort.name}`, oldValues: cohort.toObject(), severity: 'high' },
    );
  }

  async getOverview(id: string) {
    const cohort = await this.cohortModel
      .findById(id)
      .populate('facilitators', 'firstName lastName')
      .populate('coordinator', 'firstName lastName')
      .lean();
    if (!cohort) throw new NotFoundException('Cohort not found');

    const [statusBreakdown, trainees] = await Promise.all([
      this.traineeModel.aggregate([
        { $match: { cohort: new Types.ObjectId(id) } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      this.traineeModel
        .find({ cohort: id })
        .populate('member', 'firstName lastName email phone membershipStatus isActive')
        .select('member status enrollmentDate completionDate attendance.attendancePercentage academicPerformance.overallGrade')
        .sort({ enrollmentDate: 1 })
        .limit(100)
        .lean(),
    ]);

    const statusMap: Record<string, number> = {};
    for (const s of statusBreakdown) statusMap[s._id] = s.count;
    const totalTrainees = Object.values(statusMap).reduce((a, b) => a + b, 0);

    return {
      cohort,
      trainees,
      summary: {
        totalTrainees,
        statusBreakdown: statusMap,
        completionRate: totalTrainees > 0
          ? Math.round(((statusMap['COMPLETED'] || 0) / totalTrainees) * 100)
          : 0,
      },
    };
  }

  async getStatistics(branchId?: string) {
    const match: any = { isActive: true };
    if (branchId) match.branch = new Types.ObjectId(branchId);

    const [result] = await this.cohortModel.aggregate([
      { $match: match },
      {
        $facet: {
          byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
          byType: [{ $group: { _id: '$type', count: { $sum: 1 } } }],
          totals: [{
            $group: {
              _id: null,
              totalCohorts: { $sum: 1 },
              totalParticipants: { $sum: '$currentParticipants' },
              avgSize: { $avg: '$currentParticipants' },
            },
          }],
          active: [
            { $match: { status: CohortStatus.IN_PROGRESS } },
            { $sort: { startDate: 1 } },
            { $project: { name: 1, code: 1, startDate: 1, endDate: 1, currentParticipants: 1 } },
          ],
          upcoming: [
            { $match: { status: { $in: [CohortStatus.PLANNING, CohortStatus.REGISTRATION_OPEN] } } },
            { $sort: { startDate: 1 } },
            { $limit: 5 },
            { $project: { name: 1, code: 1, status: 1, startDate: 1, endDate: 1 } },
          ],
        },
      },
    ]);

    return {
      ...result.totals[0] || { totalCohorts: 0, totalParticipants: 0, avgSize: 0 },
      byStatus: result.byStatus,
      byType: result.byType,
      activeCohorts: result.active,
      upcomingCohorts: result.upcoming,
    };
  }

  async getOpenCohorts() {
    const now = new Date();
    return this.cohortModel
      .find({
        isActive: true,
        status: CohortStatus.REGISTRATION_OPEN,
        $or: [
          { registrationEndDate: { $exists: false } },
          { registrationEndDate: null },
          { registrationEndDate: { $gte: now } },
        ],
      })
      .select('name code type description startDate endDate registrationEndDate maxParticipants currentParticipants venue meetingDays meetingTime')
      .sort({ startDate: 1 })
      .limit(10)
      .lean();
  }

  async updateParticipantCount(cohortId: string, increment: number = 1): Promise<void> {
    const result = await this.cohortModel.findByIdAndUpdate(
      cohortId,
      { $inc: { currentParticipants: increment } },
      { new: true },
    );
    if (!result) throw new NotFoundException('Cohort not found');
  }
}

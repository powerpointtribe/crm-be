import {
  Injectable,
  BadRequestException,
  Logger,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  WorkerTrainee,
  WorkerTraineeDocument,
} from './schemas/worker-trainee.schema';
import { Cohort, CohortDocument } from './schemas/cohort.schema';
import { Member } from '../members/schemas/member.schema';
import { CreateWorkerTraineeDto, BulkEnrollDto, UpdateWorkerTraineeDto } from './dto/create-worker-trainee.dto';
import { PublicEnrollmentDto, SinglePublicEnrollmentDto } from './dto/public-enrollment.dto';
import { TraineeQueryDto } from './dto/trainee-query.dto';
import {
  WorkersTrainingStatus,
  AttendanceStatus,
  AssignmentStatus,
  TrainingOutcome,
  CohortStatus,
} from '../common/enums/workers-training.enum';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuditAction, AuditEntity } from '../common/enums/audit-action.enum';
import { CohortService } from './cohort.service';
import { MembersService } from '../members/members.service';

@Injectable()
export class WorkerTraineeService {
  private readonly logger = new Logger(WorkerTraineeService.name);

  constructor(
    @InjectModel(WorkerTrainee.name) private traineeModel: Model<WorkerTraineeDocument>,
    @InjectModel(Cohort.name) private cohortModel: Model<CohortDocument>,
    private auditLogsService: AuditLogsService,
    private cohortService: CohortService,
    private membersService: MembersService,
  ) {}

  // ── Enrollment ────────────────────────────────────────────

  async enroll(dto: CreateWorkerTraineeDto, enrolledBy: any): Promise<WorkerTrainee> {
    const cohort = await this.cohortModel.findById(dto.cohort).lean();
    if (!cohort) throw new NotFoundException('Cohort not found');

    if (cohort.maxParticipants > 0 && cohort.currentParticipants >= cohort.maxParticipants) {
      throw new BadRequestException('Cohort is at maximum capacity');
    }

    if (await this.traineeModel.exists({ member: dto.member, cohort: dto.cohort })) {
      throw new ConflictException('Member is already enrolled in this cohort');
    }

    const trainee = await new this.traineeModel({
      ...dto,
      status: dto.status || WorkersTrainingStatus.REGISTERED,
      enrolledBy: enrolledBy._id,
    }).save();

    await this.cohortService.updateParticipantCount(dto.cohort, 1);

    await this.auditLogsService.logAction(
      AuditAction.CREATE, AuditEntity.MEMBER, trainee._id.toString(), enrolledBy,
      { description: `Enrolled member in ${cohort.name}`, newValues: { member: dto.member, cohort: dto.cohort }, severity: 'medium' },
    );

    return trainee;
  }

  async bulkEnroll(dto: BulkEnrollDto, enrolledBy: any) {
    const cohort = await this.cohortModel.findById(dto.cohort).lean();
    if (!cohort) throw new NotFoundException('Cohort not found');

    const existing = await this.traineeModel
      .find({ cohort: dto.cohort, member: { $in: dto.members } })
      .select('member')
      .lean();
    const existingSet = new Set(existing.map(e => e.member?.toString()).filter(Boolean));

    const results = { enrolled: [] as string[], skipped: [] as string[] };
    const status = dto.status || WorkersTrainingStatus.REGISTERED;

    for (const memberId of dto.members) {
      if (existingSet.has(memberId)) {
        results.skipped.push(memberId);
        continue;
      }
      await new this.traineeModel({
        member: memberId,
        cohort: dto.cohort,
        status,
        enrolledBy: enrolledBy._id,
      }).save();
      results.enrolled.push(memberId);
    }

    if (results.enrolled.length > 0) {
      await this.cohortService.updateParticipantCount(dto.cohort, results.enrolled.length);
    }

    await this.auditLogsService.logAction(
      AuditAction.CREATE, AuditEntity.MEMBER, cohort._id.toString(), enrolledBy,
      { description: `Bulk enrolled ${results.enrolled.length} members in ${cohort.name}`, newValues: results, severity: 'medium' },
    );

    return results;
  }

  async publicEnroll(dto: SinglePublicEnrollmentDto) {
    const cohort = await this.cohortModel.findById(dto.cohort).lean();
    if (!cohort) throw new NotFoundException('Cohort not found');

    if (cohort.status !== CohortStatus.REGISTRATION_OPEN) {
      throw new BadRequestException('Registration is not currently open for this cohort');
    }

    const now = new Date();
    if (cohort.registrationStartDate && now < cohort.registrationStartDate) {
      throw new BadRequestException('Registration has not started yet');
    }
    if (cohort.registrationEndDate && now > cohort.registrationEndDate) {
      throw new BadRequestException('Registration period has ended');
    }

    if (cohort.maxParticipants > 0 && cohort.currentParticipants >= cohort.maxParticipants) {
      throw new BadRequestException('Cohort is at maximum capacity');
    }

    let member: any;
    try {
      member = await this.membersService.findByEmail(dto.email);
    } catch {
      member = await this.membersService.create({
        firstName: dto.firstName,
        lastName: dto.lastName,
        email: dto.email,
        phone: dto.phone,
      } as any);
    }

    if (await this.traineeModel.exists({ member: member._id, cohort: dto.cohort })) {
      throw new ConflictException('You are already enrolled in this cohort');
    }

    const trainee = await new this.traineeModel({
      member: member._id,
      cohort: dto.cohort,
      status: WorkersTrainingStatus.REGISTERED,
      enrolledBy: member._id,
      emergencyContact: dto.emergencyContact,
      emergencyPhone: dto.emergencyPhone,
      hasTransportation: dto.hasTransportation ?? false,
      needsAccommodation: dto.needsAccommodation ?? false,
      accommodationDetails: dto.accommodationDetails,
    }).save();

    await this.cohortService.updateParticipantCount(dto.cohort, 1);

    return { traineeId: trainee._id, cohort: { name: cohort.name, startDate: cohort.startDate } };
  }

  // ── Read ──────────────────────────────────────────────────

  async findAll(query: TraineeQueryDto) {
    const { page = 1, limit = 25, sortBy = 'enrollmentDate', sortOrder = 'desc', search, cohort, status, outcome } = query;
    const cappedLimit = Math.min(limit, 100);

    const matchStage: any = {};
    if (cohort) matchStage.cohort = new Types.ObjectId(cohort);
    if (status) matchStage.status = status;
    if (outcome) matchStage.outcome = outcome;

    const pipeline: any[] = [
      { $match: matchStage },
      {
        $lookup: {
          from: 'members',
          localField: 'member',
          foreignField: '_id',
          as: 'memberDoc',
          pipeline: [{ $project: { firstName: 1, lastName: 1, email: 1, phone: 1, membershipStatus: 1, isActive: 1 } }],
        },
      },
      { $unwind: { path: '$memberDoc', preserveNullAndEmptyArrays: true } },
    ];

    if (search) {
      const regex = { $regex: search, $options: 'i' };
      pipeline.push({
        $match: {
          $or: [
            { 'memberDoc.firstName': regex },
            { 'memberDoc.lastName': regex },
            { 'memberDoc.email': regex },
          ],
        },
      });
    }

    const countPipeline = [...pipeline, { $count: 'total' }];
    pipeline.push(
      {
        $lookup: {
          from: 'cohorts',
          localField: 'cohort',
          foreignField: '_id',
          as: 'cohortDoc',
          pipeline: [{ $project: { name: 1, code: 1, type: 1, status: 1 } }],
        },
      },
      { $unwind: { path: '$cohortDoc', preserveNullAndEmptyArrays: true } },
      { $sort: { [sortBy]: sortOrder === 'desc' ? -1 : 1 } },
      { $skip: (page - 1) * cappedLimit },
      { $limit: cappedLimit },
      {
        $project: {
          _id: 1,
          member: '$memberDoc',
          cohort: '$cohortDoc',
          status: 1,
          enrollmentDate: 1,
          completionDate: 1,
          'attendance.attendancePercentage': 1,
          'academicPerformance.overallGrade': 1,
          outcome: 1,
          tags: 1,
        },
      },
    );

    const [data, countResult] = await Promise.all([
      this.traineeModel.aggregate(pipeline),
      this.traineeModel.aggregate(countPipeline),
    ]);

    const total = countResult[0]?.total || 0;
    return {
      data,
      pagination: { page, limit: cappedLimit, pages: Math.ceil(total / cappedLimit), total },
    };
  }

  async findOne(id: string): Promise<WorkerTrainee> {
    const trainee = await this.traineeModel
      .findById(id)
      .populate('member', 'firstName lastName email phone membershipStatus isActive')
      .populate('cohort', 'name code type status startDate endDate modules assignments')
      .populate('assignedMentor', 'firstName lastName')
      .populate('supervisor', 'firstName lastName')
      .populate('assignedUnit', 'name type')
      .populate('enrolledBy', 'firstName lastName')
      .lean();
    if (!trainee) throw new NotFoundException('Trainee not found');
    return trainee as any;
  }

  async findByMember(memberId: string) {
    return this.traineeModel
      .find({ member: memberId })
      .populate('cohort', 'name code type status startDate endDate')
      .select('cohort status enrollmentDate completionDate attendance.attendancePercentage academicPerformance.overallGrade outcome')
      .sort({ enrollmentDate: -1 })
      .limit(50)
      .lean();
  }

  // ── Update ────────────────────────────────────────────────

  async update(id: string, dto: UpdateWorkerTraineeDto, updatedBy: any): Promise<WorkerTrainee> {
    const trainee = await this.traineeModel.findById(id).lean();
    if (!trainee) throw new NotFoundException('Trainee not found');

    const oldStatus = trainee.status;

    if (dto.status) {
      trainee.status = dto.status;
      if (dto.status === WorkersTrainingStatus.COMPLETED && !trainee.completionDate) {
        trainee.completionDate = new Date();
      }
      if (dto.status === WorkersTrainingStatus.DROPPED_OUT) {
        trainee.dropoutDate = new Date();
        if (dto.dropoutReason) trainee.dropoutReason = dto.dropoutReason;
      }
    }

    if (dto.assignedMentor !== undefined) trainee.assignedMentor = dto.assignedMentor as any;
    if (dto.supervisor !== undefined) trainee.supervisor = dto.supervisor as any;
    if (dto.notes !== undefined) trainee.notes = dto.notes;
    if (dto.tags) trainee.tags = dto.tags;
    trainee.updatedBy = updatedBy._id;

    const saved = await trainee.save();

    if (dto.status === WorkersTrainingStatus.COMPLETED && oldStatus !== WorkersTrainingStatus.COMPLETED) {
      if (trainee.member) {
        await this.membersService.markFoundationClassCompleted(
          trainee.member.toString(),
        );
      }
    }

    await this.auditLogsService.logAction(
      AuditAction.UPDATE, AuditEntity.MEMBER, saved._id.toString(), updatedBy,
      { description: `Updated trainee${dto.status && dto.status !== oldStatus ? `: ${oldStatus} → ${dto.status}` : ''}`, severity: 'medium' },
    );

    return saved;
  }

  async assignToUnit(
    traineeId: string,
    unitId: string,
    outcome: TrainingOutcome,
    assignedBy: any,
  ): Promise<WorkerTrainee> {
    const trainee = await this.traineeModel.findById(traineeId).lean();
    if (!trainee) throw new NotFoundException('Trainee not found');

    trainee.assignedUnit = unitId as any;
    trainee.outcome = outcome;
    trainee.placementDate = new Date();
    trainee.placementApprovedBy = assignedBy._id;
    trainee.updatedBy = assignedBy._id;

    if (!trainee.completionDate) {
      trainee.completionDate = new Date();
    }
    if (trainee.status !== WorkersTrainingStatus.COMPLETED) {
      trainee.status = WorkersTrainingStatus.COMPLETED;
    }

    const saved = await trainee.save();

    if (trainee.member) {
      const memberId = trainee.member.toString();
      await Promise.all([
        this.membersService.assignToUnit(memberId, unitId),
        this.membersService.markFoundationClassCompleted(memberId),
      ]);
    }

    await this.auditLogsService.logAction(
      AuditAction.UPDATE, AuditEntity.MEMBER, saved._id.toString(), assignedBy,
      { description: `Assigned trainee to unit, outcome: ${outcome}`, severity: 'medium' },
    );
    return saved;
  }

  async remove(id: string, deletedBy: any): Promise<void> {
    const trainee = await this.traineeModel.findById(id).lean();
    if (!trainee) throw new NotFoundException('Trainee not found');

    await this.traineeModel.deleteOne({ _id: id });
    await this.cohortService.updateParticipantCount(trainee.cohort.toString(), -1);

    await this.auditLogsService.logAction(
      AuditAction.DELETE, AuditEntity.MEMBER, id, deletedBy,
      { description: 'Removed trainee from cohort', oldValues: trainee.toObject(), severity: 'high' },
    );
  }

  // ── Attendance & Grading ──────────────────────────────────

  async recordAttendance(
    traineeId: string,
    data: { sessionId: string; sessionDate: Date; status: AttendanceStatus; checkinTime?: Date; checkoutTime?: Date; notes?: string },
    markedBy: any,
  ): Promise<WorkerTrainee> {
    const trainee = await this.traineeModel.findById(traineeId).lean();
    if (!trainee) throw new NotFoundException('Trainee not found');

    const record = { ...data, sessionId: data.sessionId as any, markedBy: markedBy._id };
    const idx = trainee.attendanceRecords.findIndex(r => r.sessionId.toString() === data.sessionId);

    if (idx >= 0) {
      trainee.attendanceRecords[idx] = record;
    } else {
      trainee.attendanceRecords.push(record);
      trainee.attendance.totalSessions += 1;
    }

    const attended = trainee.attendanceRecords.filter(r => r.status === AttendanceStatus.PRESENT || r.status === AttendanceStatus.LATE).length;
    trainee.attendance.attendedSessions = attended;
    trainee.attendance.attendancePercentage = trainee.attendance.totalSessions > 0
      ? Math.round((attended / trainee.attendance.totalSessions) * 100)
      : 0;
    trainee.attendance.excusedAbsences = trainee.attendanceRecords.filter(r => r.status === AttendanceStatus.EXCUSED).length;

    return trainee.save();
  }

  async gradeAssignment(
    traineeId: string,
    data: { assignmentId: string; title: string; score: number; maxScore: number; grade?: string; feedback?: string },
    gradedBy: any,
  ): Promise<WorkerTrainee> {
    const trainee = await this.traineeModel.findById(traineeId).lean();
    if (!trainee) throw new NotFoundException('Trainee not found');

    const idx = trainee.assignments.findIndex(a => a.assignmentId.toString() === data.assignmentId);
    if (idx < 0) throw new NotFoundException('Assignment not found for this trainee');

    trainee.assignments[idx] = {
      ...trainee.assignments[idx],
      ...data,
      assignmentId: data.assignmentId as any,
      status: AssignmentStatus.GRADED,
      gradedBy: gradedBy._id,
    };

    this.recalcAcademics(trainee);
    return trainee.save();
  }

  private recalcAcademics(trainee: WorkerTrainee): void {
    const graded = trainee.assignments.filter(a => a.status === AssignmentStatus.GRADED && a.score !== undefined);
    if (!graded.length) return;

    const totalScore = graded.reduce((s, a) => s + (a.score || 0), 0);
    const totalMax = graded.reduce((s, a) => s + a.maxScore, 0);
    const pct = totalMax > 0 ? (totalScore / totalMax) * 100 : 0;

    trainee.academicPerformance = {
      totalAssignments: trainee.assignments.length,
      submittedAssignments: trainee.assignments.filter(a => a.status !== AssignmentStatus.NOT_SUBMITTED).length,
      gradedAssignments: graded.length,
      passedAssignments: graded.filter(a => ((a.score || 0) / a.maxScore) * 100 >= 60).length,
      averageScore: Math.round(pct * 10) / 10,
      overallGrade: Math.round(pct * 10) / 10,
    };
  }

  // ── Statistics ─────────────────────────────────────────────

  async getStatistics(cohortId?: string, branchId?: string) {
    const match: any = {};
    if (branchId) match.branch = new Types.ObjectId(branchId);
    if (cohortId) match.cohort = new Types.ObjectId(cohortId);

    const [result] = await this.traineeModel.aggregate([
      { $match: match },
      {
        $facet: {
          byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
          byOutcome: [
            { $match: { outcome: { $exists: true, $ne: null } } },
            { $group: { _id: '$outcome', count: { $sum: 1 } } },
          ],
          totals: [{
            $group: {
              _id: null,
              total: { $sum: 1 },
              avgAttendance: { $avg: '$attendance.attendancePercentage' },
              avgGrade: { $avg: '$academicPerformance.overallGrade' },
            },
          }],
        },
      },
    ]);

    const totals = result.totals[0] || { total: 0, avgAttendance: 0, avgGrade: 0 };

    return {
      totalTrainees: totals.total,
      avgAttendance: Math.round((totals.avgAttendance || 0) * 10) / 10,
      avgGrade: Math.round((totals.avgGrade || 0) * 10) / 10,
      byStatus: result.byStatus,
      byOutcome: result.byOutcome,
    };
  }

  async bulkEnrollFromForm(enrollmentData: PublicEnrollmentDto) {
    const cohort = await this.cohortModel.findById(enrollmentData.cohortId).lean();
    if (!cohort) {
      throw new NotFoundException('Cohort not found');
    }

    if (cohort.status !== CohortStatus.REGISTRATION_OPEN) {
      throw new BadRequestException('Registration is not open for this cohort');
    }

    if (cohort.registrationEndDate && new Date() > cohort.registrationEndDate) {
      throw new BadRequestException('Registration period has ended');
    }

    if (
      cohort.maxParticipants > 0 &&
      cohort.currentParticipants + enrollmentData.trainees.length >
        cohort.maxParticipants
    ) {
      throw new BadRequestException('Not enough places left in this cohort');
    }

    const results: {
      successful: Array<{
        firstName: string;
        lastName: string;
        email: string;
        traineeId: Types.ObjectId;
      }>;
      failed: Array<{
        firstName: string;
        lastName: string;
        email: string;
        error: string;
      }>;
      total: number;
    } = { successful: [], failed: [], total: enrollmentData.trainees.length };

    for (const t of enrollmentData.trainees) {
      const applicant = {
        firstName: t.firstName.trim(),
        lastName: t.lastName.trim(),
        email: t.email.trim().toLowerCase(),
        phone: t.phone.trim(),
      };
      const who = {
        firstName: applicant.firstName,
        lastName: applicant.lastName,
        email: applicant.email,
      };
      try {
        const saved = await this.traineeModel.create({
          cohort: cohort._id,
          applicant,
          status: WorkersTrainingStatus.REGISTERED,
          emergencyContact: t.emergencyContact,
          emergencyPhone: t.emergencyPhone,
          medicalNotes: t.medicalNotes,
          dietaryRestrictions: t.dietaryRestrictions,
          hasTransportation: t.hasTransportation ?? false,
          needsAccommodation: t.needsAccommodation ?? false,
          accommodationDetails: t.accommodationDetails,
        });
        await this.cohortService.updateParticipantCount(
          cohort._id.toString(),
          1,
        );
        results.successful.push({ ...who, traineeId: saved._id });
      } catch (error) {
        if (error?.code === 11000) {
          results.failed.push({
            ...who,
            error: 'Already enrolled in this cohort',
          });
          continue;
        }
        this.logger.error(
          `Public enrolment failed for cohort ${cohort._id}: ${error?.message}`,
        );
        results.failed.push({ ...who, error: 'Could not save enrolment' });
      }
    }

    return results;
  }
}

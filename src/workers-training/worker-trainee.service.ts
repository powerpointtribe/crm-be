import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AuditAction } from '../common/enums/audit-action.enum';
import {
  CohortStatus,
  TrainingOutcome,
  WorkersTrainingStatus,
} from '../common/enums/workers-training.enum';
import { GroupType } from '../common/enums/group-types.enum';
import { toObjectId } from '../common/utils/object-id.util';
import { Group, GroupDocument } from '../groups/schemas/group.schema';
import { MembersService } from '../members/members.service';
import { Member, MemberDocument } from '../members/schemas/member.schema';
import { CampusScope, CohortService, escapeRegex } from './cohort.service';
import { PublicEnrollmentDto } from './dto/public-enrollment.dto';
import { EnrolDto, ListTraineesDto, UpdateTraineeDto } from './dto/workers-training.dto';
import { Cohort, CohortDocument } from './schemas/cohort.schema';
import {
  WorkerTrainee,
  WorkerTraineeDocument,
} from './schemas/worker-trainee.schema';

const DEFAULT_PAGE_SIZE = 10;
const CLOSED = [CohortStatus.COMPLETED, CohortStatus.CANCELLED];

const PERSON = 'firstName lastName email phone profilePicture';

@Injectable()
export class WorkerTraineeService {
  private readonly logger = new Logger(WorkerTraineeService.name);

  constructor(
    @InjectModel(WorkerTrainee.name) private readonly trainees: Model<WorkerTraineeDocument>,
    @InjectModel(Cohort.name) private readonly cohortModel: Model<CohortDocument>,
    @InjectModel(Member.name) private readonly memberModel: Model<MemberDocument>,
    @InjectModel(Group.name) private readonly groups: Model<GroupDocument>,
    private readonly cohorts: CohortService,
    private readonly members: MembersService,
  ) {}

  private async load(id: string, scope: CampusScope): Promise<WorkerTraineeDocument> {
    const trainee = Types.ObjectId.isValid(id) ? await this.trainees.findById(id).exec() : null;
    if (!trainee) throw new NotFoundException('Trainee not found');
    this.cohorts.assertScope(trainee.branch, scope, 'Trainee');
    return trainee;
  }

  // ─── Enrolment ────────────────────────────────────────────

  /** Staff enrol members of the cohort's campus. People already in are skipped. */
  async enrol(dto: EnrolDto, scope: CampusScope, user: any) {
    const cohort = await this.cohorts.load(dto.cohort, scope);
    if (CLOSED.includes(cohort.status)) {
      throw new BadRequestException('This cohort is over. Nobody can be added to it.');
    }
    const ids = [...new Set(dto.members)];
    const found = await this.memberModel
      .find({ _id: { $in: ids }, branch: cohort.branch })
      .select('_id')
      .lean()
      .exec();
    if (found.length !== ids.length) {
      throw new BadRequestException('Some of these people are not members of this campus');
    }
    const already = await this.trainees
      .find({ cohort: cohort._id, member: { $in: ids } })
      .select('member')
      .lean()
      .exec();
    const inAlready = new Set(already.map((t) => String(t.member)));
    const fresh = ids.filter((id) => !inAlready.has(id));
    if (!fresh.length) return { enrolled: 0, skipped: ids.length };

    if (!(await this.cohorts.takeSeats(cohort._id, fresh.length))) {
      const left = Math.max(cohort.maxParticipants - cohort.currentParticipants, 0);
      throw new BadRequestException(
        left ? `Only ${left} place${left === 1 ? '' : 's'} left in this cohort` : 'This cohort is full',
      );
    }
    const status =
      cohort.status === CohortStatus.IN_PROGRESS
        ? WorkersTrainingStatus.IN_PROGRESS
        : WorkersTrainingStatus.REGISTERED;
    let enrolled = 0;
    try {
      for (const member of fresh) {
        try {
          await this.trainees.create({
            branch: cohort.branch,
            cohort: cohort._id,
            member,
            status,
            enrolledBy: user._id,
          });
          enrolled++;
        } catch (error: any) {
          // Someone else enrolled the same person a moment ago.
          if (error?.code !== 11000) throw error;
        }
      }
    } finally {
      await this.cohorts.giveBackSeats(cohort._id, fresh.length - enrolled);
    }
    this.cohorts.log(AuditAction.CREATE, String(cohort._id), user, `Enrolled ${enrolled} people in ${cohort.name}`);
    return { enrolled, skipped: ids.length - enrolled };
  }

  /**
   * The public sign-up form. Applicants are saved with their contact details
   * only; staff link each one to a member record afterwards.
   */
  async bulkEnrollFromForm(enrollmentData: PublicEnrollmentDto) {
    const cohort = await this.cohortModel.findById(enrollmentData.cohortId).lean();
    if (!cohort || cohort.isActive === false) throw new NotFoundException('Cohort not found');
    if (cohort.status !== CohortStatus.REGISTRATION_OPEN) {
      throw new BadRequestException('Registration is not open for this cohort');
    }
    const now = new Date();
    if (cohort.registrationStartDate && now < cohort.registrationStartDate) {
      throw new BadRequestException('Registration has not started yet');
    }
    if (cohort.registrationEndDate && now > cohort.registrationEndDate) {
      throw new BadRequestException('Registration period has ended');
    }
    const count = enrollmentData.trainees.length;
    if (!(await this.cohorts.takeSeats(cohort._id, count))) {
      throw new BadRequestException('Not enough places left in this cohort');
    }

    const results: {
      successful: Array<{ firstName: string; lastName: string; email: string; traineeId: Types.ObjectId }>;
      failed: Array<{ firstName: string; lastName: string; email: string; error: string }>;
      total: number;
    } = { successful: [], failed: [], total: count };

    try {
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
          const saved = await this.trainees.create({
            branch: cohort.branch,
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
          results.successful.push({ ...who, traineeId: saved._id });
        } catch (error: any) {
          if (error?.code === 11000) {
            results.failed.push({ ...who, error: 'Already enrolled in this cohort' });
            continue;
          }
          this.logger.error(`Public enrolment failed for cohort ${cohort._id}: ${error?.message}`);
          results.failed.push({ ...who, error: 'Could not save enrolment' });
        }
      }
    } finally {
      await this.cohorts.giveBackSeats(cohort._id, count - results.successful.length);
    }
    return results;
  }

  // ─── Reading ──────────────────────────────────────────────

  async list(campus: string, query: ListTraineesDto) {
    const page = query.page || 1;
    const limit = query.limit || DEFAULT_PAGE_SIZE;
    const match: Record<string, any> = { branch: toObjectId(campus) };
    if (query.cohort) match.cohort = toObjectId(query.cohort);
    if (query.status) match.status = query.status;
    if (query.show === 'unplaced') {
      match.status = WorkersTrainingStatus.COMPLETED;
      match.member = { $type: 'objectId' };
      match.assignedUnit = null;
    }
    if (query.show === 'unlinked') match.member = null;

    const pipeline: any[] = [
      { $match: match },
      {
        $lookup: {
          from: 'members',
          localField: 'member',
          foreignField: '_id',
          as: 'member',
          pipeline: [{ $project: { firstName: 1, lastName: 1, email: 1, phone: 1, profilePicture: 1 } }],
        },
      },
      { $unwind: { path: '$member', preserveNullAndEmptyArrays: true } },
    ];
    if (query.search?.trim()) {
      const rx = { $regex: escapeRegex(query.search.trim()), $options: 'i' };
      pipeline.push({
        $match: {
          $or: [
            { 'member.firstName': rx },
            { 'member.lastName': rx },
            { 'member.email': rx },
            { 'applicant.firstName': rx },
            { 'applicant.lastName': rx },
            { 'applicant.email': rx },
          ],
        },
      });
    }
    pipeline.push({
      $facet: {
        total: [{ $count: 'n' }],
        data: [
          { $sort: { enrollmentDate: -1, _id: -1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $lookup: {
              from: 'cohorts',
              localField: 'cohort',
              foreignField: '_id',
              as: 'cohort',
              pipeline: [
                {
                  $project: {
                    name: 1,
                    code: 1,
                    type: 1,
                    status: 1,
                    minimumAttendance: 1,
                    markedSessions: {
                      $size: {
                        $filter: {
                          input: { $ifNull: ['$sessions', []] },
                          cond: { $ne: [{ $ifNull: ['$$this.markedAt', null] }, null] },
                        },
                      },
                    },
                  },
                },
              ],
            },
          },
          { $unwind: { path: '$cohort', preserveNullAndEmptyArrays: true } },
          {
            $lookup: {
              from: 'groups',
              localField: 'assignedUnit',
              foreignField: '_id',
              as: 'assignedUnit',
              pipeline: [{ $project: { name: 1 } }],
            },
          },
          { $unwind: { path: '$assignedUnit', preserveNullAndEmptyArrays: true } },
          {
            $project: {
              member: 1,
              applicant: 1,
              cohort: 1,
              status: 1,
              enrollmentDate: 1,
              completionDate: 1,
              dropoutReason: 1,
              assignedUnit: 1,
              placementDate: 1,
              attended: { $size: { $ifNull: ['$sessionsAttended', []] } },
            },
          },
        ],
      },
    });
    const [result] = await this.trainees.aggregate(pipeline);
    return { data: result?.data || [], total: result?.total?.[0]?.n || 0, page, limit };
  }

  async get(id: string, scope: CampusScope): Promise<any> {
    const trainee = await this.load(id, scope);
    await trainee.populate([
      { path: 'member', select: PERSON },
      { path: 'cohort', select: 'name code type status startDate endDate minimumAttendance sessions' },
      { path: 'assignedUnit', select: 'name' },
      { path: 'enrolledBy', select: 'firstName lastName' },
      { path: 'placementApprovedBy', select: 'firstName lastName' },
    ]);
    const out: any = trainee.toObject();
    // If the applicant's email matches a member of this campus, offer the link.
    if (!trainee.member && trainee.applicant?.email) {
      out.suggestedMember = await this.memberModel
        .findOne({ email: trainee.applicant.email, branch: trainee.branch })
        .select('firstName lastName email phone')
        .lean()
        .exec();
    }
    return out;
  }

  /** A member's training history, newest first. */
  async byMember(memberId: string, scope: CampusScope) {
    if (!Types.ObjectId.isValid(memberId)) throw new NotFoundException('Member not found');
    const filter: Record<string, any> = { member: memberId };
    if (!scope.all) filter.branch = scope.own;
    return this.trainees
      .find(filter)
      .populate('cohort', 'name code type status startDate endDate')
      .populate('assignedUnit', 'name')
      .select('cohort status enrollmentDate completionDate assignedUnit')
      .sort({ enrollmentDate: -1 })
      .limit(50)
      .lean()
      .exec();
  }

  // ─── Changing ─────────────────────────────────────────────

  async update(id: string, dto: UpdateTraineeDto, scope: CampusScope, user: any): Promise<any> {
    const trainee = await this.load(id, scope);
    const set: Record<string, any> = { updatedBy: user._id };
    const unset: Record<string, ''> = {};

    if (dto.notes !== undefined) {
      if (dto.notes === null || !dto.notes.trim()) unset.notes = '';
      else set.notes = dto.notes.trim();
    }
    const changing = dto.status && dto.status !== trainee.status;
    if (changing) {
      set.status = dto.status;
      if (dto.status === WorkersTrainingStatus.COMPLETED) {
        set.completionDate = new Date();
      } else {
        unset.completionDate = '';
        // Placement only stands for someone who completed.
        if (trainee.assignedUnit) {
          throw new BadRequestException(
            'This person has been placed in a unit, so their training stays completed',
          );
        }
      }
      if (dto.status === WorkersTrainingStatus.DROPPED_OUT) {
        set.dropoutDate = new Date();
        if (dto.dropoutReason?.trim()) set.dropoutReason = dto.dropoutReason.trim();
      } else {
        unset.dropoutDate = '';
        unset.dropoutReason = '';
      }
    } else if (dto.dropoutReason !== undefined && trainee.status === WorkersTrainingStatus.DROPPED_OUT) {
      if (dto.dropoutReason === null || !dto.dropoutReason.trim()) unset.dropoutReason = '';
      else set.dropoutReason = dto.dropoutReason.trim();
    }

    const saved = await this.trainees
      .findOneAndUpdate(
        { _id: trainee._id, status: trainee.status },
        { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
        { new: true },
      )
      .exec();
    if (!saved) throw new ConflictException('This record was just changed by someone else. Reload and try again.');

    if (changing) {
      if (dto.status === WorkersTrainingStatus.COMPLETED && saved.member) {
        this.cohorts.afterCompletion(String(saved.member));
      }
      this.cohorts.log(AuditAction.UPDATE, String(saved._id), user, `Trainee ${trainee.status} → ${dto.status}`);
    }
    return saved;
  }

  /** Ties a public applicant to their member record. */
  async link(id: string, memberId: string, scope: CampusScope, user: any): Promise<any> {
    const trainee = await this.load(id, scope);
    if (trainee.member) throw new BadRequestException('This person is already linked to a member');
    const member = await this.memberModel
      .findOne({ _id: memberId, branch: trainee.branch })
      .select('_id firstName lastName')
      .lean()
      .exec();
    if (!member) throw new BadRequestException('That member is not in this campus');
    try {
      const saved = await this.trainees
        .findOneAndUpdate(
          { _id: trainee._id, member: null },
          { $set: { member: member._id, updatedBy: user._id } },
          { new: true },
        )
        .exec();
      if (!saved) throw new ConflictException('This person was just linked by someone else');
      if (saved.status === WorkersTrainingStatus.COMPLETED) this.cohorts.afterCompletion(String(member._id));
      this.cohorts.log(
        AuditAction.UPDATE,
        String(saved._id),
        user,
        `Linked applicant to member ${member.firstName} ${member.lastName}`,
      );
      return saved;
    } catch (error: any) {
      if (error?.code === 11000) {
        throw new ConflictException('That member is already enrolled in this cohort');
      }
      throw error;
    }
  }

  /** Places someone who finished the training in a unit of their campus. */
  async place(id: string, unitId: string, scope: CampusScope, user: any): Promise<any> {
    const trainee = await this.load(id, scope);
    if (!trainee.member) {
      throw new BadRequestException('Link this person to a member record before placing them in a unit');
    }
    if (trainee.status !== WorkersTrainingStatus.COMPLETED) {
      throw new BadRequestException('Only someone who has completed the training can be placed in a unit');
    }
    const unit = await this.groups
      .findOne({ _id: unitId, branch: trainee.branch, type: GroupType.UNIT })
      .select('_id name')
      .lean()
      .exec();
    if (!unit) throw new BadRequestException('That unit is not in this campus');

    // The member's unit is the point of this action, so it is done first and
    // a failure stops the placement being recorded.
    await this.members.assignToUnit(String(trainee.member), String(unit._id));
    const saved = await this.trainees
      .findOneAndUpdate(
        { _id: trainee._id },
        {
          $set: {
            assignedUnit: unit._id,
            outcome: TrainingOutcome.ASSIGNED_TO_UNIT,
            placementDate: new Date(),
            placementApprovedBy: user._id,
            updatedBy: user._id,
          },
        },
        { new: true },
      )
      .populate('assignedUnit', 'name')
      .exec();
    this.cohorts.log(AuditAction.UPDATE, String(trainee._id), user, `Placed trainee in unit ${unit.name}`);
    return saved;
  }

  /** Takes someone off a cohort and frees their place. */
  async remove(id: string, scope: CampusScope, user: any) {
    const trainee = await this.load(id, scope);
    if (trainee.assignedUnit) {
      throw new BadRequestException('This person has been placed in a unit. Their record is kept.');
    }
    const result = await this.trainees.deleteOne({ _id: trainee._id });
    if (result.deletedCount) await this.cohorts.giveBackSeats(trainee.cohort, 1);
    this.cohorts.log(AuditAction.DELETE, String(trainee._id), user, 'Removed a trainee from a cohort');
    return { deleted: true };
  }
}

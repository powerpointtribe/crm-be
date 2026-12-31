import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model, Types } from 'mongoose';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { Branch, BranchDocument } from '../branches/schemas/branch.schema';
import { AuditAction, AuditEntity } from '../common/enums/audit-action.enum';
import {
  CohortStatus,
  CohortType,
  WorkersTrainingStatus,
} from '../common/enums/workers-training.enum';
import { toObjectId } from '../common/utils/object-id.util';
import { MembersService } from '../members/members.service';
import {
  CreateCohortDto,
  ListCohortsDto,
  MarkAttendanceDto,
  SessionDto,
  UpdateCohortDto,
} from './dto/workers-training.dto';
import { Cohort, CohortDocument } from './schemas/cohort.schema';
import {
  WorkerTrainee,
  WorkerTraineeDocument,
} from './schemas/worker-trainee.schema';

/** Which campuses the caller may touch: their own, or any. */
export interface CampusScope {
  own?: string;
  all: boolean;
}

const DEFAULT_PAGE_SIZE = 10;
const MAX_SESSIONS = 100;
const REGISTER_CAP = 2000;

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const CODE_PREFIX: Record<CohortType, string> = {
  [CohortType.DAVID_COMPANY]: 'DC',
  [CohortType.LXL_FOUNDATION]: 'LXF',
  [CohortType.LXL_INTERMEDIATE]: 'LXI',
  [CohortType.LXL_ADVANCED]: 'LXA',
  [CohortType.PASTORAL_TRAINING]: 'PT',
  [CohortType.MINISTRY_LEADERSHIP]: 'ML',
  [CohortType.SPECIAL_TRAINING]: 'ST',
};

/** The stages a cohort may move to from each stage. */
const NEXT: Record<CohortStatus, CohortStatus[]> = {
  [CohortStatus.PLANNING]: [CohortStatus.REGISTRATION_OPEN, CohortStatus.IN_PROGRESS, CohortStatus.CANCELLED],
  [CohortStatus.REGISTRATION_OPEN]: [
    CohortStatus.REGISTRATION_CLOSED,
    CohortStatus.IN_PROGRESS,
    CohortStatus.PLANNING,
    CohortStatus.CANCELLED,
  ],
  [CohortStatus.REGISTRATION_CLOSED]: [
    CohortStatus.REGISTRATION_OPEN,
    CohortStatus.IN_PROGRESS,
    CohortStatus.CANCELLED,
  ],
  [CohortStatus.IN_PROGRESS]: [CohortStatus.COMPLETED, CohortStatus.CANCELLED],
  [CohortStatus.COMPLETED]: [CohortStatus.IN_PROGRESS],
  [CohortStatus.CANCELLED]: [CohortStatus.PLANNING],
  [CohortStatus.POSTPONED]: [CohortStatus.PLANNING, CohortStatus.CANCELLED],
};

const OVER = [CohortStatus.COMPLETED, CohortStatus.CANCELLED];
const ACTIVE_TRAINEE = [WorkersTrainingStatus.REGISTERED, WorkersTrainingStatus.IN_PROGRESS];

/** Classes whose register has been saved. Attendance is measured against these. */
export const markedCount = (cohort: Pick<Cohort, 'sessions'>) =>
  (cohort.sessions || []).filter((s) => s.markedAt).length;

/** How many marked classes a trainee must have attended to complete. */
export const classesNeeded = (cohort: Pick<Cohort, 'sessions' | 'minimumAttendance'>) =>
  Math.ceil((markedCount(cohort) * (cohort.minimumAttendance ?? 0)) / 100);

@Injectable()
export class CohortService implements OnModuleInit {
  private readonly logger = new Logger(CohortService.name);

  constructor(
    @InjectModel(Cohort.name) private readonly cohorts: Model<CohortDocument>,
    @InjectModel(WorkerTrainee.name) private readonly trainees: Model<WorkerTraineeDocument>,
    @InjectModel(Branch.name) private readonly branches: Model<BranchDocument>,
    private readonly members: MembersService,
    private readonly audit: AuditLogsService,
  ) {}

  /**
   * Earlier versions left indexes the schemas no longer describe (a text
   * index, a non-unique cohort code). Bring them in line on start-up.
   */
  async onModuleInit() {
    for (const model of [this.cohorts, this.trainees] as Model<any>[]) {
      try {
        const dropped = await model.syncIndexes();
        if (dropped.length) {
          this.logger.log(`${model.collection.name}: dropped stale indexes ${dropped.join(', ')}`);
        }
      } catch (error: any) {
        this.logger.error(`Could not sync indexes on ${model.collection.name}: ${error?.message}`);
      }
    }
  }

  // ─── Access ───────────────────────────────────────────────

  assertScope(branch: Types.ObjectId | string | undefined, scope: CampusScope, what: string) {
    if (!scope.all && String(branch) !== scope.own) {
      throw new NotFoundException(`${what} not found`);
    }
  }

  /** A cohort the caller may see. Removed cohorts read as not found. */
  async load(id: string, scope: CampusScope): Promise<CohortDocument> {
    const cohort = Types.ObjectId.isValid(id) ? await this.cohorts.findById(id).exec() : null;
    if (!cohort || cohort.isActive === false) throw new NotFoundException('Cohort not found');
    this.assertScope(cohort.branch, scope, 'Cohort');
    return cohort;
  }

  log(action: AuditAction, id: string, user: any, description: string, extra: Record<string, any> = {}) {
    // Audit is a side effect: it must never hold up or fail the action.
    void Promise.resolve()
      .then(() => this.audit.logAction(action, AuditEntity.SYSTEM, id, user, { description, ...extra }))
      .catch((error) => this.logger.warn(`Audit log failed: ${error?.message}`));
  }

  // ─── Cohorts ──────────────────────────────────────────────

  private checkDates(start: Date, end: Date, regStart?: Date | null, regEnd?: Date | null) {
    if (start > end) throw new BadRequestException('The end date cannot be before the start date');
    if (regStart && regEnd && regStart > regEnd) {
      throw new BadRequestException('Registration cannot close before it opens');
    }
  }

  private newCode(type: CohortType, start: Date) {
    const yymm = start.toISOString().slice(2, 7).replace('-', '');
    const tail = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, 'X');
    return `${CODE_PREFIX[type] || 'WT'}-${yymm}-${tail}`;
  }

  async create(campus: string, dto: CreateCohortDto, user: any): Promise<any> {
    const startDate = new Date(dto.startDate);
    const endDate = new Date(dto.endDate);
    const regStart = dto.registrationStartDate ? new Date(dto.registrationStartDate) : undefined;
    const regEnd = dto.registrationEndDate ? new Date(dto.registrationEndDate) : undefined;
    this.checkDates(startDate, endDate, regStart, regEnd);

    const given = dto.code?.trim().toUpperCase();
    for (let attempt = 0; ; attempt++) {
      try {
        const cohort = await this.cohorts.create({
          branch: campus,
          name: dto.name.trim(),
          code: given || this.newCode(dto.type, startDate),
          type: dto.type,
          description: dto.description?.trim() || undefined,
          startDate,
          endDate,
          registrationStartDate: regStart,
          registrationEndDate: regEnd,
          maxParticipants: dto.maxParticipants ?? 0,
          minimumAttendance: dto.minimumAttendance ?? 75,
          venue: dto.venue?.trim() || undefined,
          meetingDays: dto.meetingDays?.trim() || undefined,
          meetingTime: dto.meetingTime?.trim() || undefined,
          cost: dto.cost ?? 0,
          facilitators: dto.facilitators || [],
          coordinator: dto.coordinator || undefined,
          notes: dto.notes?.trim() || undefined,
          createdBy: user._id,
        });
        this.log(AuditAction.CREATE, String(cohort._id), user, `Created cohort ${cohort.name} (${cohort.code})`);
        return cohort;
      } catch (error: any) {
        if (error?.code !== 11000) throw error;
        if (given) throw new ConflictException(`Another cohort already uses the code ${given}`);
        if (attempt >= 4) throw new ConflictException('Could not make a cohort code. Please try again.');
      }
    }
  }

  async list(campus: string, query: ListCohortsDto) {
    const page = query.page || 1;
    const limit = query.limit || DEFAULT_PAGE_SIZE;
    const filter: FilterQuery<CohortDocument> = { branch: campus, isActive: { $ne: false } };
    if (query.status) filter.status = query.status;
    else if (query.show === 'current') filter.status = { $nin: OVER };
    else if (query.show === 'past') filter.status = { $in: OVER };
    if (query.type) filter.type = query.type;
    if (query.search?.trim()) {
      const rx = new RegExp(escapeRegex(query.search.trim()), 'i');
      filter.$or = [{ name: rx }, { code: rx }];
    }
    const [data, total] = await Promise.all([
      this.cohorts
        .find(filter)
        .select('-notes -facilitators')
        .populate('coordinator', 'firstName lastName')
        .sort({ startDate: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
        .exec(),
      this.cohorts.countDocuments(filter),
    ]);
    return { data, total, page, limit };
  }

  async get(id: string, scope: CampusScope): Promise<any> {
    const cohort = await this.load(id, scope);
    await cohort.populate([
      { path: 'facilitators', select: 'firstName lastName' },
      { path: 'coordinator', select: 'firstName lastName' },
      { path: 'createdBy', select: 'firstName lastName' },
    ]);
    const needed = classesNeeded(cohort);
    const [byStatus, unplaced, unlinked, ready] = await Promise.all([
      this.trainees.aggregate([
        { $match: { cohort: cohort._id } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      this.trainees.countDocuments({
        cohort: cohort._id,
        status: WorkersTrainingStatus.COMPLETED,
        member: { $type: 'objectId' },
        assignedUnit: null,
      }),
      this.trainees.countDocuments({ cohort: cohort._id, member: null }),
      markedCount(cohort)
        ? this.trainees.countDocuments({
            cohort: cohort._id,
            status: WorkersTrainingStatus.IN_PROGRESS,
            $expr: { $gte: [{ $size: { $ifNull: ['$sessionsAttended', []] } }, needed] },
          })
        : 0,
    ]);
    const people: Record<string, number> = {};
    for (const row of byStatus) people[row._id] = row.count;
    return {
      ...cohort.toObject(),
      people,
      unplaced,
      unlinked,
      readyToComplete: ready,
      markedSessions: markedCount(cohort),
      classesNeeded: needed,
    };
  }

  async update(id: string, dto: UpdateCohortDto, scope: CampusScope, user: any): Promise<any> {
    const cohort = await this.load(id, scope);
    const date = (v: string | null | undefined, now?: Date) =>
      v === undefined ? now : v === null ? undefined : new Date(v);
    this.checkDates(
      date(dto.startDate, cohort.startDate)!,
      date(dto.endDate, cohort.endDate)!,
      date(dto.registrationStartDate, cohort.registrationStartDate),
      date(dto.registrationEndDate, cohort.registrationEndDate),
    );

    const set: Record<string, any> = { updatedBy: user._id };
    const unset: Record<string, ''> = {};
    const text = ['description', 'venue', 'meetingDays', 'meetingTime', 'notes'] as const;
    for (const key of text) {
      const value = dto[key];
      if (value === undefined) continue;
      if (value === null || !value.trim()) unset[key] = '';
      else set[key] = value.trim();
    }
    for (const key of ['registrationStartDate', 'registrationEndDate'] as const) {
      const value = dto[key];
      if (value === undefined) continue;
      if (value === null) unset[key] = '';
      else set[key] = new Date(value);
    }
    if (dto.coordinator !== undefined) {
      if (dto.coordinator === null) unset.coordinator = '';
      else set.coordinator = dto.coordinator;
    }
    if (dto.name !== undefined) set.name = dto.name.trim();
    if (dto.type !== undefined) set.type = dto.type;
    if (dto.startDate !== undefined) set.startDate = new Date(dto.startDate);
    if (dto.endDate !== undefined) set.endDate = new Date(dto.endDate);
    if (dto.minimumAttendance !== undefined) set.minimumAttendance = dto.minimumAttendance;
    if (dto.cost !== undefined) set.cost = dto.cost;
    if (dto.facilitators !== undefined) set.facilitators = dto.facilitators;

    // The limit may not drop below the people already enrolled, even if
    // someone enrols while this request is in flight.
    const filter: FilterQuery<CohortDocument> = { _id: cohort._id };
    if (dto.maxParticipants !== undefined) {
      set.maxParticipants = dto.maxParticipants;
      if (dto.maxParticipants > 0) filter.currentParticipants = { $lte: dto.maxParticipants };
    }

    const saved = await this.cohorts
      .findOneAndUpdate(
        filter,
        { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
        { new: true, runValidators: true },
      )
      .exec();
    if (!saved) {
      throw new BadRequestException(
        `${cohort.currentParticipants} people are already enrolled. The limit cannot be lower than that.`,
      );
    }
    this.log(AuditAction.UPDATE, String(saved._id), user, `Updated cohort ${saved.name}`);
    return saved;
  }

  async setStatus(id: string, status: CohortStatus, scope: CampusScope, user: any): Promise<any> {
    const cohort = await this.load(id, scope);
    if (cohort.status === status) return cohort;
    if (!(NEXT[cohort.status] || []).includes(status)) {
      throw new BadRequestException('This cohort cannot move to that stage from where it is now');
    }
    const saved = await this.cohorts
      .findOneAndUpdate(
        { _id: cohort._id, status: cohort.status },
        { $set: { status, updatedBy: user._id } },
        { new: true },
      )
      .exec();
    if (!saved) throw new ConflictException('This cohort was just changed by someone else. Reload and try again.');

    // Starting the training starts it for everyone who registered.
    if (status === CohortStatus.IN_PROGRESS) {
      await this.trainees.updateMany(
        { cohort: cohort._id, status: WorkersTrainingStatus.REGISTERED },
        { $set: { status: WorkersTrainingStatus.IN_PROGRESS } },
      );
    }
    this.log(AuditAction.UPDATE, String(saved._id), user, `Cohort ${saved.name}: ${cohort.status} → ${status}`);
    return saved;
  }

  /** Deletes a cohort nobody ever enrolled in; otherwise takes it off the lists. */
  async remove(id: string, scope: CampusScope, user: any) {
    const cohort = await this.load(id, scope);
    const hasPeople = await this.trainees.exists({ cohort: cohort._id });
    if (!hasPeople) {
      await this.cohorts.deleteOne({ _id: cohort._id });
      this.log(AuditAction.DELETE, String(cohort._id), user, `Deleted cohort ${cohort.name}`);
      return { archived: false };
    }
    if (await this.trainees.exists({ cohort: cohort._id, status: { $in: ACTIVE_TRAINEE } })) {
      throw new BadRequestException(
        'People are still in this training. Complete or cancel the cohort before removing it.',
      );
    }
    await this.cohorts.updateOne({ _id: cohort._id }, { $set: { isActive: false, updatedBy: user._id } });
    this.log(AuditAction.DELETE, String(cohort._id), user, `Archived cohort ${cohort.name}`);
    return { archived: true };
  }

  // ─── Classes and the register ─────────────────────────────

  private session(cohort: CohortDocument, sessionId: string) {
    const session = cohort.sessions.find((s) => String(s._id) === sessionId);
    if (!session) throw new NotFoundException('Class not found');
    return session;
  }

  async addSession(id: string, dto: SessionDto, scope: CampusScope, user: any): Promise<any> {
    const cohort = await this.load(id, scope);
    const session = { _id: new Types.ObjectId(), title: dto.title.trim(), date: new Date(dto.date) };
    // The size guard is part of the write, so two people adding at once
    // cannot go past the cap.
    const saved = await this.cohorts
      .findOneAndUpdate(
        { _id: cohort._id, [`sessions.${MAX_SESSIONS - 1}`]: { $exists: false } },
        { $push: { sessions: { $each: [session], $sort: { date: 1 } } }, $set: { updatedBy: user._id } },
        { new: true },
      )
      .exec();
    if (!saved) throw new BadRequestException(`A cohort can have at most ${MAX_SESSIONS} classes`);
    return saved;
  }

  async updateSession(id: string, sessionId: string, dto: SessionDto, scope: CampusScope, user: any): Promise<any> {
    const cohort = await this.load(id, scope);
    this.session(cohort, sessionId);
    await this.cohorts.updateOne(
      { _id: cohort._id, 'sessions._id': toObjectId(sessionId) },
      {
        $set: {
          'sessions.$.title': dto.title.trim(),
          'sessions.$.date': new Date(dto.date),
          updatedBy: user._id,
        },
      },
    );
    // Keep the classes in date order.
    return this.cohorts
      .findOneAndUpdate({ _id: cohort._id }, { $push: { sessions: { $each: [], $sort: { date: 1 } } } }, { new: true })
      .exec();
  }

  async removeSession(id: string, sessionId: string, scope: CampusScope, user: any): Promise<any> {
    const cohort = await this.load(id, scope);
    this.session(cohort, sessionId);
    const sid = toObjectId(sessionId);
    const saved = await this.cohorts
      .findOneAndUpdate(
        { _id: cohort._id },
        { $pull: { sessions: { _id: sid } }, $set: { updatedBy: user._id } },
        { new: true },
      )
      .exec();
    await this.trainees.updateMany({ cohort: cohort._id, sessionsAttended: sid }, { $pull: { sessionsAttended: sid } });
    this.log(AuditAction.DELETE, String(cohort._id), user, `Removed a class from ${cohort.name}`);
    return saved;
  }

  /** Everyone in the cohort with whether they were at this class. */
  async register(id: string, sessionId: string, scope: CampusScope) {
    const cohort = await this.load(id, scope);
    const session = this.session(cohort, sessionId);
    const people = await this.trainees
      .find({ cohort: cohort._id, status: { $ne: WorkersTrainingStatus.DROPPED_OUT } })
      .select('member applicant.firstName applicant.lastName status sessionsAttended')
      .populate('member', 'firstName lastName')
      .limit(REGISTER_CAP)
      .lean()
      .exec();
    const rows = people
      .map((p: any) => ({
        _id: p._id,
        firstName: p.member?.firstName || p.applicant?.firstName || '',
        lastName: p.member?.lastName || p.applicant?.lastName || '',
        status: p.status,
        present: (p.sessionsAttended || []).some((s: any) => String(s) === sessionId),
      }))
      .sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`));
    return { session, people: rows };
  }

  /**
   * Saves the register of one class: the listed trainees were present,
   * everyone else in the cohort was absent. Saving again replaces it.
   */
  async markAttendance(id: string, sessionId: string, dto: MarkAttendanceDto, scope: CampusScope, user: any) {
    const cohort = await this.load(id, scope);
    this.session(cohort, sessionId);
    const sid = toObjectId(sessionId);
    const present = dto.present.map((p) => toObjectId(p));

    await Promise.all([
      this.trainees.updateMany(
        { cohort: cohort._id, _id: { $in: present }, status: { $ne: WorkersTrainingStatus.DROPPED_OUT } },
        { $addToSet: { sessionsAttended: sid } },
      ),
      this.trainees.updateMany(
        { cohort: cohort._id, _id: { $nin: present }, sessionsAttended: sid },
        { $pull: { sessionsAttended: sid } },
      ),
    ]);
    const presentCount = await this.trainees.countDocuments({ cohort: cohort._id, sessionsAttended: sid });
    await this.cohorts.updateOne(
      { _id: cohort._id, 'sessions._id': sid },
      {
        $set: {
          'sessions.$.markedAt': new Date(),
          'sessions.$.markedBy': user._id,
          'sessions.$.presentCount': presentCount,
        },
      },
    );
    this.log(AuditAction.UPDATE, String(cohort._id), user, `Marked a class register for ${cohort.name}`, {
      newValues: { presentCount },
    });
    return { presentCount };
  }

  /**
   * Completes everyone still in training who attended enough of the marked
   * classes. People below the mark stay as they are.
   */
  async completeQualified(id: string, scope: CampusScope, user: any) {
    const cohort = await this.load(id, scope);
    if (!markedCount(cohort)) {
      throw new BadRequestException('Mark at least one class register first');
    }
    const needed = classesNeeded(cohort);
    const ready = await this.trainees
      .find({
        cohort: cohort._id,
        status: WorkersTrainingStatus.IN_PROGRESS,
        $expr: { $gte: [{ $size: { $ifNull: ['$sessionsAttended', []] } }, needed] },
      })
      .select('_id member')
      .lean()
      .exec();
    const now = new Date();
    const result = await this.trainees.updateMany(
      { _id: { $in: ready.map((r) => r._id) }, status: WorkersTrainingStatus.IN_PROGRESS },
      { $set: { status: WorkersTrainingStatus.COMPLETED, completionDate: now, updatedBy: user._id } },
    );
    for (const row of ready) if (row.member) this.afterCompletion(String(row.member));
    const stillIn = await this.trainees.countDocuments({
      cohort: cohort._id,
      status: WorkersTrainingStatus.IN_PROGRESS,
    });
    this.log(AuditAction.UPDATE, String(cohort._id), user, `Completed ${result.modifiedCount} trainees in ${cohort.name}`);
    return { completed: result.modifiedCount, stillInTraining: stillIn };
  }

  /** Follow-on from completing: flag it on the member. Never blocks the action. */
  afterCompletion(memberId: string) {
    void Promise.resolve()
      .then(() => this.members.markFoundationClassCompleted(memberId))
      .catch((error) => this.logger.warn(`Could not flag completion on member ${memberId}: ${error?.message}`));
  }

  // ─── Seats ────────────────────────────────────────────────

  /**
   * Takes `count` places in one write, so a full cohort can never be
   * over-filled by people enrolling at the same moment.
   */
  async takeSeats(cohortId: Types.ObjectId | string, count: number): Promise<boolean> {
    const taken = await this.cohorts
      .findOneAndUpdate(
        {
          _id: cohortId,
          $or: [
            { maxParticipants: { $lte: 0 } },
            { $expr: { $lte: [{ $add: ['$currentParticipants', count] }, '$maxParticipants'] } },
          ],
        },
        { $inc: { currentParticipants: count } },
        { new: true },
      )
      .select('_id')
      .lean()
      .exec();
    return !!taken;
  }

  async giveBackSeats(cohortId: Types.ObjectId | string, count: number): Promise<void> {
    if (count <= 0) return;
    await this.cohorts.updateOne(
      { _id: cohortId, currentParticipants: { $gte: count } },
      { $inc: { currentParticipants: -count } },
    );
  }

  // ─── Summary and the public list ──────────────────────────

  async summary(campus: string) {
    const branch = toObjectId(campus);
    const yearStart = new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
    const live = { branch, isActive: { $ne: false } };
    const [running, open, inTraining, completedThisYear, unplaced, unlinked] = await Promise.all([
      this.cohorts.countDocuments({ ...live, status: CohortStatus.IN_PROGRESS }),
      this.cohorts.countDocuments({ ...live, status: CohortStatus.REGISTRATION_OPEN }),
      this.trainees.countDocuments({ branch, status: { $in: ACTIVE_TRAINEE } }),
      this.trainees.countDocuments({
        branch,
        status: WorkersTrainingStatus.COMPLETED,
        completionDate: { $gte: yearStart },
      }),
      this.trainees.countDocuments({
        branch,
        status: WorkersTrainingStatus.COMPLETED,
        member: { $type: 'objectId' },
        assignedUnit: null,
      }),
      this.trainees.countDocuments({ branch, member: null, status: { $in: ACTIVE_TRAINEE } }),
    ]);
    return { running, open, inTraining, completedThisYear, unplaced, unlinked };
  }

  /** Cohorts people can sign up for right now. Public: only safe fields. */
  async getOpenCohorts(campusSlug?: string) {
    const now = new Date();
    const filter: FilterQuery<CohortDocument> = {
      isActive: { $ne: false },
      status: CohortStatus.REGISTRATION_OPEN,
      $and: [
        { $or: [{ registrationStartDate: null }, { registrationStartDate: { $lte: now } }] },
        { $or: [{ registrationEndDate: null }, { registrationEndDate: { $gte: now } }] },
      ],
    };
    if (campusSlug?.trim()) {
      const campus = await this.branches
        .findOne({ slug: campusSlug.trim().toLowerCase() })
        .select('_id')
        .lean()
        .exec();
      if (!campus) return [];
      filter.branch = campus._id;
    }
    const rows = await this.cohorts
      .find(filter)
      .select(
        'name code type description startDate endDate registrationEndDate maxParticipants currentParticipants venue meetingDays meetingTime cost branch',
      )
      .populate('branch', 'name slug')
      .sort({ startDate: 1 })
      .limit(20)
      .lean()
      .exec();
    return rows.map((c: any) => ({
      ...c,
      campus: c.branch ? { name: c.branch.name, slug: c.branch.slug } : null,
      branch: undefined,
      full: c.maxParticipants > 0 && c.currentParticipants >= c.maxParticipants,
    }));
  }
}

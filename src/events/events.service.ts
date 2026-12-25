import { publicEventFilter } from './utils/public-event-filter.util';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Logger,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, FilterQuery } from 'mongoose';
import {
  Event,
  EventDocument,
  EventStatus,
  EventType,
} from './schemas/event.schema';
import {
  EventRegistration,
  EventRegistrationDocument,
  RegistrationStatus,
  AttendeeType,
} from './schemas/event-registration.schema';
import {
  EventAnnouncement,
  EventAnnouncementDocument,
} from './schemas/event-announcement.schema';
import {
  EventSession,
  EventSessionDocument,
  SessionStatus,
} from './schemas/event-session.schema';
import {
  SessionAttendance,
  SessionAttendanceDocument,
  SessionAttendanceStatus,
} from './schemas/session-attendance.schema';
import {
  EventPartner,
  EventPartnerDocument,
  PartnerStatus,
} from './schemas/event-partner.schema';
import {
  AccountabilityEntry,
  AccountabilityEntryDocument,
} from './schemas/accountability-entry.schema';
import {
  Testimony,
  TestimonyDocument,
} from './schemas/testimony.schema';
import {
  Feedback,
  FeedbackDocument,
} from './schemas/feedback.schema';
import {
  RecordAccountabilityDto,
  AccountabilityQueryDto,
} from './dto/accountability.dto';
import { CreateEventDto } from './dto/create-event.dto';
import { UpdateEventDto } from './dto/update-event.dto';
import { EventSearchDto } from './dto/event-search.dto';
import {
  AddCommitteeMemberDto,
  UpdateCommitteeMemberDto,
} from './dto/add-committee-member.dto';
import {
  CreateRegistrationDto,
  UpdateRegistrationStatusDto,
  UpdateRegistrationDetailsDto,
  RegistrationSearchDto,
} from './dto/create-registration.dto';
import { PublicRegistrationDto } from './dto/public-registration.dto';
import { SubmitApplicationDto } from './dto/submit-application.dto';
import {
  SubmitPartnerDto,
  UpdatePartnerStatusDto,
  UpdatePartnerDetailsDto,
  QueryPartnersDto,
  ContactPartnerDto,
  BulkPartnerEmailDto,
} from './dto/partner.dto';
import {
  CreateSessionDto,
  UpdateSessionDto,
  RecordSessionAttendanceDto,
  BulkRecordAttendanceDto,
  RecordAssessmentResultDto,
  SessionSearchDto,
} from './dto/session.dto';
import {
  EventAnalyticsQueryDto,
  EventOverviewStatsDto,
  RegistrationAnalyticsDto,
  SessionAnalyticsDto,
  AttendeeProgressDto,
  TrainingCompletionSummaryDto,
  FullEventAnalyticsDto,
  ParticipantAccountabilityDto,
  EventParticipantAccountabilitySummaryDto,
  TrainingAccountabilityReportDto,
  ParticipantAccountabilityQueryDto,
  AttendanceTrendDto,
  TrendAnalyticsQueryDto,
  RegistrationFunnelDto,
  CheckInAnalyticsDto,
  EventCommitteeAnalyticsDto,
  CommitteeMemberPerformanceDto,
  EventsDashboardAnalyticsDto,
  MemberEngagementAnalyticsDto,
} from './dto/event-analytics.dto';
import {
  buildDistribution,
  SCHOOL_FIELD_KEYS,
  SCHOOL_ALIASES,
  HEARD_ABOUT_FIELD_KEYS,
  HEARD_ABOUT_ALIASES,
} from './utils/custom-field-distribution.util';
import {
  PaginatedResult,
  createPaginatedResult,
} from '../common/utils/pagination.util';
import {
  BranchAccessService,
  BranchFilterContext,
} from '../common/services/branch-access.service';
import { Member, MemberDocument } from '../members/schemas/member.schema';
import { EmailProvider } from '../notifications/providers/email.provider';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { QueueName, JobType } from '../common/interfaces/queue-job.interface';
import { PortalService } from '../portal/portal.service';
import { LmsService } from '../lms/lms.service';

@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);

  constructor(
    @InjectModel(Event.name) private eventModel: Model<EventDocument>,
    @InjectModel(EventRegistration.name)
    private registrationModel: Model<EventRegistrationDocument>,
    @InjectModel(EventAnnouncement.name)
    private announcementModel: Model<EventAnnouncementDocument>,
    @InjectModel(EventSession.name)
    private sessionModel: Model<EventSessionDocument>,
    @InjectModel(SessionAttendance.name)
    private sessionAttendanceModel: Model<SessionAttendanceDocument>,
    @InjectModel(EventPartner.name)
    private partnerModel: Model<EventPartnerDocument>,
    @InjectModel(AccountabilityEntry.name)
    private accountabilityModel: Model<AccountabilityEntryDocument>,
    @InjectModel(Testimony.name)
    private testimonyModel: Model<TestimonyDocument>,
    @InjectModel(Feedback.name)
    private feedbackModel: Model<FeedbackDocument>,
    @InjectModel(Member.name)
    private memberModel: Model<MemberDocument>,
    private branchAccessService: BranchAccessService,
    private emailProvider: EmailProvider,
    @InjectQueue(QueueName.EMAIL_NOTIFICATIONS)
    private emailQueue: Queue,
    private portalService: PortalService,
    @Inject(forwardRef(() => LmsService))
    private lmsService: LmsService,
  ) {}

  // ========== EVENT CRUD OPERATIONS ==========

  async create(createEventDto: CreateEventDto): Promise<EventDocument> {
    // Validate dates
    const startDate = new Date(createEventDto.startDate);
    const endDate = new Date(createEventDto.endDate);

    if (startDate > endDate) {
      throw new BadRequestException('Start date must be before end date');
    }

    // Generate registration slug if not provided
    let registrationSlug = createEventDto.registrationSlug;
    if (!registrationSlug && createEventDto.title) {
      registrationSlug = this.generateSlug(createEventDto.title);
    }

    // Check if slug is unique
    if (registrationSlug) {
      const existingSlug = await this.eventModel.findOne({ registrationSlug });
      if (existingSlug) {
        // Append random string to make unique
        registrationSlug = `${registrationSlug}-${Date.now().toString(36)}`;
      }
    }

    // Generate API key if integration mode is 'api'
    if (createEventDto.registrationSettings?.integrationMode === 'api') {
      createEventDto.registrationSettings.apiKey = `evt_${randomBytes(24).toString('hex')}`;
    }
    // Always strip client-provided apiKey when not in api mode
    if (
      createEventDto.registrationSettings?.apiKey &&
      createEventDto.registrationSettings?.integrationMode !== 'api'
    ) {
      delete createEventDto.registrationSettings.apiKey;
    }

    // Transform committee members
    const committee = createEventDto.committee?.map((c) => ({
      member: new Types.ObjectId(c.member),
      role: c.role,
      assignedAt: new Date(),
    }));

    const event = new this.eventModel({
      ...createEventDto,
      registrationSlug,
      committee,
      organizer: createEventDto.organizer
        ? new Types.ObjectId(createEventDto.organizer)
        : undefined,
      branch: new Types.ObjectId(createEventDto.branch),
    });

    return event.save();
  }

  async findAll(
    searchDto: EventSearchDto,
    branchFilterContext?: BranchFilterContext,
    scopedEventIds?: Types.ObjectId[],
  ): Promise<PaginatedResult<EventDocument>> {
    const {
      page = 1,
      limit = 10,
      search,
      type,
      status,
      branchId,
      organizerId,
      startDateFrom,
      startDateTo,
      tag,
      sortBy = 'startDate',
      sortOrder = 'asc',
    } = searchDto;

    const filter: FilterQuery<EventDocument> = {};

    // Text search
    if (search) {
      filter.$or = [
        { title: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
      ];
    }

    // Type filter
    if (type) {
      filter.type = type;
    }

    // Status filter
    if (status) {
      filter.status = status;
    }

    // Branch filter - apply branch access control
    if (branchFilterContext) {
      const updatedFilter = this.branchAccessService.applyBranchFilter(
        filter,
        branchFilterContext,
        'branch',
      );
      Object.assign(filter, updatedFilter);
    } else if (branchId) {
      filter.branch = new Types.ObjectId(branchId);
    }

    // Organizer filter
    if (organizerId) {
      filter.organizer = new Types.ObjectId(organizerId);
    }

    // Date range filters
    if (startDateFrom || startDateTo) {
      filter.startDate = {};
      if (startDateFrom) {
        filter.startDate.$gte = new Date(startDateFrom);
      }
      if (startDateTo) {
        filter.startDate.$lte = new Date(startDateTo);
      }
    }

    // Tag filter
    if (tag) {
      filter.tags = tag;
    }

    // Scoped event access — restrict to specific events when set
    if (scopedEventIds?.length) {
      filter._id = { $in: scopedEventIds };
    }

    const skip = (page - 1) * limit;
    const sortOptions: any = { [sortBy]: sortOrder === 'asc' ? 1 : -1 };

    const [data, total] = await Promise.all([
      this.eventModel
        .find(filter)
        .populate('branch', 'name')
        .populate('organizer', 'firstName lastName email')
        .populate('committee.member', 'firstName lastName email')
        .sort(sortOptions)
        .skip(skip)
        .limit(limit)
        .exec(),
      this.eventModel.countDocuments(filter),
    ]);

    return createPaginatedResult(data, total, page, limit);
  }

  /**
   * The next registrant after `currentRegId` (by registration order). Defaults
   * to the next one who has NOT submitted their application; pass applied='yes'
   * for the next who has, or 'any' to ignore application status.
   */
  async getNextRegistration(
    eventId: string,
    currentRegId: string,
    applied: 'yes' | 'no' | 'any' = 'no',
  ): Promise<{ nextId: string | null }> {
    const current = await this.registrationModel
      .findById(currentRegId)
      .select('registeredAt');
    if (!current) throw new NotFoundException('Registration not found');

    const filter: FilterQuery<EventRegistrationDocument> = {
      event: new Types.ObjectId(eventId),
      _id: { $ne: current._id },
      registeredAt: { $lt: current.registeredAt },
    };
    if (applied === 'yes') filter.applicationSubmittedAt = { $ne: null };
    else if (applied === 'no')
      filter.applicationSubmittedAt = { $in: [null, undefined] };

    const next = await this.registrationModel
      .findOne(filter)
      .sort({ registeredAt: -1 })
      .select('_id');
    return { nextId: next ? String(next._id) : null };
  }

  async findById(id: string): Promise<EventDocument> {
    const event = await this.eventModel
      .findById(id)
      .populate('branch', 'name')
      .populate('organizer', 'firstName lastName email phone')
      .populate('committee.member', 'firstName lastName email phone')
      .exec();

    if (!event) {
      throw new NotFoundException(`Event with ID ${id} not found`);
    }

    return event;
  }

  /**
   * Events the given member facilitates — i.e. is on the committee of, or
   * organizes. Powers the facilitator dashboard event picker. If the member
   * holds a broad "view all events" permission (admins), we return every
   * event so they can manage any cohort.
   */
  async getEventsForFacilitator(member: any, canViewAll = false) {
    const memberId = member?._id || member?.sub;
    const filter = canViewAll
      ? {}
      : {
          $or: [
            { 'committee.member': memberId },
            { organizer: memberId },
          ],
        };

    const events = await this.eventModel
      .find(filter)
      .select(
        'title type status startDate endDate registrationSlug registrationCount committee organizer bannerImage',
      )
      .sort({ startDate: -1 })
      .limit(100)
      .lean()
      .exec();

    const myId = String(memberId || '');
    return events.map((e: any) => {
      const onCommittee = (e.committee || []).some(
        (c: any) => String(c.member) === myId,
      );
      const isOrganizer = String(e.organizer || '') === myId;
      return {
        id: String(e._id),
        title: e.title,
        type: e.type,
        status: e.status,
        startDate: e.startDate,
        endDate: e.endDate,
        slug: e.registrationSlug,
        registrationCount: e.registrationCount || 0,
        bannerImage: e.bannerImage,
        role: isOrganizer
          ? 'organizer'
          : onCommittee
            ? (e.committee || []).find((c: any) => String(c.member) === myId)
                ?.role || 'facilitator'
            : 'admin',
      };
    });
  }

  /** Like findBySlug, for public routes: draft events are treated as not found. */
  async findPublicBySlug(slug: string): Promise<EventDocument> {
    const event = await this.eventModel
      .findOne(publicEventFilter(slug))
      .populate('branch', 'name')
      .populate('organizer', 'firstName lastName email')
      .exec();

    if (!event) {
      throw new NotFoundException(`Event with slug "${slug}" not found`);
    }

    return event;
  }

  async findBySlug(slug: string): Promise<EventDocument> {
    const event = await this.eventModel
      .findOne({ registrationSlug: slug })
      .populate('branch', 'name')
      .populate('organizer', 'firstName lastName email')
      .exec();

    if (!event) {
      throw new NotFoundException(`Event with slug "${slug}" not found`);
    }

    return event;
  }

  async update(
    id: string,
    updateEventDto: UpdateEventDto,
  ): Promise<EventDocument> {
    const event = await this.eventModel.findById(id);
    if (!event) {
      throw new NotFoundException(`Event with ID ${id} not found`);
    }

    // Validate dates if provided
    const startDate = updateEventDto.startDate
      ? new Date(updateEventDto.startDate)
      : event.startDate;
    const endDate = updateEventDto.endDate
      ? new Date(updateEventDto.endDate)
      : event.endDate;

    if (startDate > endDate) {
      throw new BadRequestException('Start date must be before end date');
    }

    // Check slug uniqueness if changing
    if (
      updateEventDto.registrationSlug &&
      updateEventDto.registrationSlug !== event.registrationSlug
    ) {
      const existingSlug = await this.eventModel.findOne({
        registrationSlug: updateEventDto.registrationSlug,
        _id: { $ne: id },
      });
      if (existingSlug) {
        throw new ConflictException('Registration slug already in use');
      }
    }

    // Transform committee members if provided
    if (updateEventDto.committee) {
      (updateEventDto as any).committee = updateEventDto.committee.map((c) => ({
        member: new Types.ObjectId(c.member),
        role: c.role,
        assignedAt: new Date(),
      }));
    }

    // Generate API key if switching to 'api' integration mode
    if (updateEventDto.registrationSettings?.integrationMode === 'api') {
      if (!event.registrationSettings?.apiKey) {
        const regSettings = updateEventDto.registrationSettings || ({} as any);
        regSettings.apiKey = `evt_${randomBytes(24).toString('hex')}`;
        updateEventDto.registrationSettings = regSettings;
      }
    }
    // Strip client-provided apiKey when not in api mode
    if (
      updateEventDto.registrationSettings?.apiKey &&
      updateEventDto.registrationSettings?.integrationMode !== 'api'
    ) {
      delete updateEventDto.registrationSettings.apiKey;
    }

    // Transform ObjectId fields
    if (updateEventDto.organizer) {
      (updateEventDto as any).organizer = new Types.ObjectId(
        updateEventDto.organizer,
      );
    }
    if (updateEventDto.branch) {
      (updateEventDto as any).branch = new Types.ObjectId(
        updateEventDto.branch,
      );
    }

    // Deep-merge registrationSettings so an update that omits config fields
    // (e.g. senderEmail, senderName, applicationBaseUrl) preserves them instead
    // of wiping the whole object. Fields the caller DOES send still override.
    if (updateEventDto.registrationSettings) {
      const existingSettings =
        (event.registrationSettings as any)?.toObject?.() ??
        event.registrationSettings ??
        {};
      (updateEventDto as any).registrationSettings = {
        ...existingSettings,
        ...updateEventDto.registrationSettings,
      };
    }

    Object.assign(event, updateEventDto);
    return event.save();
  }

  async regenerateApiKey(eventId: string): Promise<{ apiKey: string }> {
    const event = await this.eventModel.findById(eventId);
    if (!event) {
      throw new NotFoundException(`Event with ID ${eventId} not found`);
    }
    if (event.registrationSettings?.integrationMode !== 'api') {
      throw new BadRequestException('Event is not in API integration mode');
    }
    const apiKey = `evt_${randomBytes(24).toString('hex')}`;
    event.registrationSettings.apiKey = apiKey;
    await event.save();
    return { apiKey };
  }

  async remove(id: string): Promise<void> {
    const event = await this.eventModel.findById(id);
    if (!event) {
      throw new NotFoundException(`Event with ID ${id} not found`);
    }

    // Delete all registrations for this event
    await this.registrationModel.deleteMany({ event: event._id });

    await this.eventModel.findByIdAndDelete(id);
  }

  // ========== COMMITTEE MANAGEMENT ==========

  async addCommitteeMember(
    eventId: string,
    dto: AddCommitteeMemberDto,
  ): Promise<EventDocument> {
    const event = await this.eventModel.findById(eventId);
    if (!event) {
      throw new NotFoundException(`Event with ID ${eventId} not found`);
    }

    // Check if member is already in committee
    const existingMember = event.committee.find(
      (c) => c.member.toString() === dto.memberId,
    );
    if (existingMember) {
      throw new ConflictException('Member is already in the committee');
    }

    event.committee.push({
      member: new Types.ObjectId(dto.memberId),
      role: dto.role,
      assignedAt: new Date(),
    });

    return event.save();
  }

  async updateCommitteeMember(
    eventId: string,
    memberId: string,
    dto: UpdateCommitteeMemberDto,
  ): Promise<EventDocument> {
    const event = await this.eventModel.findById(eventId);
    if (!event) {
      throw new NotFoundException(`Event with ID ${eventId} not found`);
    }

    const memberIndex = event.committee.findIndex(
      (c) => c.member.toString() === memberId,
    );
    if (memberIndex === -1) {
      throw new NotFoundException('Member not found in committee');
    }

    event.committee[memberIndex].role = dto.role;
    return event.save();
  }

  async removeCommitteeMember(
    eventId: string,
    memberId: string,
  ): Promise<EventDocument> {
    const event = await this.eventModel.findById(eventId);
    if (!event) {
      throw new NotFoundException(`Event with ID ${eventId} not found`);
    }

    const memberIndex = event.committee.findIndex(
      (c) => c.member.toString() === memberId,
    );
    if (memberIndex === -1) {
      throw new NotFoundException('Member not found in committee');
    }

    event.committee.splice(memberIndex, 1);
    return event.save();
  }

  // ========== REGISTRATION MANAGEMENT ==========

  async getRegistrations(
    eventId: string,
    searchDto: RegistrationSearchDto,
  ): Promise<PaginatedResult<EventRegistrationDocument>> {
    const event = await this.eventModel.findById(eventId);
    if (!event) {
      throw new NotFoundException(`Event with ID ${eventId} not found`);
    }

    const {
      page = 1,
      limit = 10,
      search,
      status,
      attendeeType,
      admissionStatus,
      applicationSubmitted,
    } = searchDto;

    const filter: FilterQuery<EventRegistrationDocument> = {
      event: event._id,
    };

    // Search by name or email
    if (search) {
      filter.$or = [
        { 'attendeeInfo.firstName': { $regex: search, $options: 'i' } },
        { 'attendeeInfo.lastName': { $regex: search, $options: 'i' } },
        { 'attendeeInfo.email': { $regex: search, $options: 'i' } },
      ];
    }

    if (status) {
      filter.status = status;
    }

    if (attendeeType) {
      filter.attendeeType = attendeeType;
    }

    if (admissionStatus) {
      filter.admissionStatus = admissionStatus;
    }

    // Whether the application form was actually submitted.
    if (applicationSubmitted === 'yes') {
      filter.applicationSubmittedAt = { $ne: null };
    } else if (applicationSubmitted === 'no') {
      filter.applicationSubmittedAt = { $in: [null, undefined] };
    }

    const skip = (page - 1) * limit;

    const [data, total] = await Promise.all([
      this.registrationModel
        .find(filter)
        .populate('member', 'firstName lastName email phone')
        .sort({ registeredAt: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.registrationModel.countDocuments(filter),
    ]);

    return createPaginatedResult(data, total, page, limit);
  }

  /** Fetch a single registration (for the admin single-registration view). */
  async getRegistrationById(
    eventId: string,
    registrationId: string,
  ): Promise<EventRegistrationDocument> {
    const registration = await this.registrationModel
      .findOne({
        _id: registrationId,
        event: new Types.ObjectId(eventId),
      })
      .populate('member', 'firstName lastName email phone')
      .exec();

    if (!registration) {
      throw new NotFoundException('Registration not found');
    }

    return registration;
  }

  /**
   * Regenerate a registrant's application link (new token) and email it to the
   * registrant's email or a different address. Unlocks the application for
   * (re)submission while preserving any answers already saved. Admin action.
   */
  async regenerateApplicationLink(
    eventId: string,
    registrationId: string,
    email?: string,
  ): Promise<{ applicationUrl?: string; sentTo: string | null }> {
    const event = await this.eventModel.findById(eventId);
    if (!event) {
      throw new NotFoundException('Event not found');
    }

    const registration = await this.registrationModel.findOne({
      _id: registrationId,
      event: new Types.ObjectId(eventId),
    });
    if (!registration) {
      throw new NotFoundException('Registration not found');
    }

    // Fresh token + unlock for (re)submission. Existing answers are preserved.
    registration.applicationToken = randomBytes(24).toString('hex');
    registration.applicationSubmittedAt = undefined;
    await registration.save();

    const applicationUrl = this.buildApplicationUrl(
      event.registrationSettings?.applicationBaseUrl,
      registration.applicationToken,
    );

    const sentTo = (email || registration.attendeeInfo.email || '')
      .trim()
      .toLowerCase();

    if (sentTo) {
      await this.emailQueue
        .add(JobType.EVENT_REGISTRATION_CONFIRMATION, {
          registrationId: registration._id.toString(),
          email: sentTo,
          firstName: registration.attendeeInfo.firstName,
          lastName: registration.attendeeInfo.lastName,
          eventTitle: event.title,
          eventDate: event.startDate,
          eventLocation: event.location?.name || '',
          checkInCode: registration.checkInCode,
          customFieldResponses: registration.customFieldResponses,
          confirmationTemplateId:
            event.registrationSettings?.confirmationTemplateId?.toString(),
          senderEmail: event.registrationSettings?.senderEmail,
          senderName: event.registrationSettings?.senderName,
          applicationUrl,
        })
        .catch((err) => {
          this.logger.error(
            `Failed to queue application link email for ${sentTo}: ${err.message}`,
          );
        });
    }

    return { applicationUrl, sentTo: sentTo || null };
  }

  /**
   * Set a registrant's admission decision. Accepting IS admission: it
   * provisions an LMS portal account (without emailing) and immediately sends
   * the personalized admission letter (PDF + brochure) for CMIT. The
   * set-password invite is decoupled — an admin sends it later, manually, via
   * `sendPortalInvite` / `sendPortalInvitesToAllAccepted`.
   */
  /** Public (unauthenticated) Q&A feed for a cohort's marketing page. */
  getPublicQaFeed(slug: string) {
    return this.lmsService.getPublicQaFeed(slug);
  }

  async setAdmission(
    eventId: string,
    registrationId: string,
    admissionStatus: 'accepted' | 'rejected' | 'waitlisted' | 'applied',
  ): Promise<{
    success: true;
    admissionStatus: string;
    admissionLetterSentTo: string | null;
  }> {
    const event = await this.eventModel.findById(eventId);
    if (!event) {
      throw new NotFoundException('Event not found');
    }
    const registration = await this.registrationModel.findOne({
      _id: registrationId,
      event: new Types.ObjectId(eventId),
    });
    if (!registration) {
      throw new NotFoundException('Registration not found');
    }

    registration.admissionStatus = admissionStatus;
    if (admissionStatus === 'accepted' && !registration.acceptedAt) {
      registration.acceptedAt = new Date();
    }
    await registration.save();

    let admissionLetterSentTo: string | null = null;
    if (admissionStatus === 'accepted') {
      // Ensure the portal account exists, but do NOT email the invite yet.
      await this.portalService.ensureAccount(registration);
      // Send the admission letter (idempotent; CMIT-only inside the method).
      try {
        const res = await this.lmsService.sendAdmissionLetterForRegistration(
          registration,
          event,
        );
        if (res.sent) {
          admissionLetterSentTo = registration.attendeeInfo?.email ?? null;
        }
      } catch (e) {
        this.logger.warn(
          `Admission letter on accept failed for ${registration.attendeeInfo?.email}: ${(e as Error).message}`,
        );
      }
    }

    return { success: true, admissionStatus, admissionLetterSentTo };
  }

  /**
   * Manually (re)issue the set-password invite for one accepted registration.
   * Admin action — typically on the programme's kickoff day.
   */
  async sendPortalInvite(
    eventId: string,
    registrationId: string,
  ): Promise<{ sentTo: string | null }> {
    const event = await this.eventModel.findById(eventId);
    if (!event) throw new NotFoundException('Event not found');
    const registration = await this.registrationModel.findOne({
      _id: registrationId,
      event: new Types.ObjectId(eventId),
    });
    if (!registration) throw new NotFoundException('Registration not found');
    if (registration.admissionStatus !== 'accepted') {
      throw new BadRequestException(
        'Only accepted registrants can be sent a password-setup invite.',
      );
    }
    return this.portalService.provisionAndInvite(registration, event);
  }

  /**
   * Manually send the set-password invite to every accepted registration for an
   * event. Admin action — the "open the portal for everyone" button.
   */
  async sendPortalInvitesToAllAccepted(
    eventId: string,
  ): Promise<{ sent: number; failed: number; total: number }> {
    const event = await this.eventModel.findById(eventId);
    if (!event) throw new NotFoundException('Event not found');
    const regs = await this.registrationModel.find({
      event: new Types.ObjectId(eventId),
      admissionStatus: 'accepted',
    }).limit(10000);
    let sent = 0;
    let failed = 0;
    for (const reg of regs) {
      try {
        const { sentTo } = await this.portalService.provisionAndInvite(
          reg,
          event,
        );
        sentTo ? (sent += 1) : (failed += 1);
      } catch (e) {
        failed += 1;
        this.logger.warn(
          `Portal invite failed for ${reg.attendeeInfo?.email}: ${(e as Error).message}`,
        );
      }
    }
    return { sent, failed, total: regs.length };
  }

  // Auto-send the set-password (login) invite ~15 minutes after acceptance.
  //
  // DISABLED — the set-password link is now embedded directly in the admission
  // letter (see LmsService.sendAdmissionLetterForRegistration), so accepted
  // learners can log in immediately without a separate invite email. The method
  // is kept (no @Cron) in case a standalone invite sweep is ever needed again;
  // the manual `sendPortalInvite` / `sendPortalInvitesToAllAccepted` remain for
  // re-sends. Idempotent via `portalInviteSentAt`; scoped to CMIT; batch-capped.
  private readonly PORTAL_INVITE_DELAY_MS = 15 * 60 * 1000;
  private readonly PORTAL_INVITE_BATCH = 40;

  async autoSendDuePortalInvites(): Promise<void> {
    const event = await this.eventModel.findOne({
      registrationSlug: 'cmit-cohort-1',
    });
    if (!event) return;

    const cutoff = new Date(Date.now() - this.PORTAL_INVITE_DELAY_MS);
    const due = await this.registrationModel
      .find({
        event: event._id,
        admissionStatus: 'accepted',
        acceptedAt: { $ne: null, $lte: cutoff },
        $or: [
          { portalInviteSentAt: { $exists: false } },
          { portalInviteSentAt: null },
        ],
      })
      .limit(this.PORTAL_INVITE_BATCH);
    if (!due.length) return;

    let sent = 0;
    for (const reg of due) {
      try {
        const { sentTo } = await this.portalService.provisionAndInvite(
          reg,
          event,
        );
        reg.portalInviteSentAt = new Date();
        await reg.save();
        if (sentTo) sent += 1;
      } catch (e) {
        this.logger.warn(
          `Auto portal invite failed for ${reg.attendeeInfo?.email}: ${(e as Error).message}`,
        );
      }
    }
    if (sent) {
      this.logger.log(`Auto-sent ${sent} portal invite(s) 15min post-accept`);
    }
  }

  async createRegistration(
    eventId: string,
    dto: CreateRegistrationDto,
  ): Promise<EventRegistrationDocument> {
    const event = await this.eventModel.findById(eventId);
    if (!event) {
      throw new NotFoundException(`Event with ID ${eventId} not found`);
    }

    // Check if registration is open
    if (!event.registrationSettings?.isOpen) {
      throw new BadRequestException('Registration is closed for this event');
    }

    // Check registration deadline
    if (
      event.registrationSettings?.deadline &&
      new Date() > new Date(event.registrationSettings.deadline)
    ) {
      throw new BadRequestException('Registration deadline has passed');
    }

    // Check max attendees
    if (event.registrationSettings?.maxAttendees) {
      const currentCount = await this.registrationModel.countDocuments({
        event: event._id,
        status: {
          $in: [RegistrationStatus.PENDING, RegistrationStatus.CONFIRMED],
        },
      });

      if (currentCount >= event.registrationSettings.maxAttendees) {
        if (event.registrationSettings.allowWaitlist) {
          dto.status = RegistrationStatus.WAITLISTED;
        } else {
          throw new BadRequestException('Event is at full capacity');
        }
      }
    }

    // Check for duplicate registration by member
    if (dto.memberId) {
      const existingReg = await this.registrationModel.findOne({
        event: event._id,
        member: new Types.ObjectId(dto.memberId),
      });
      if (existingReg) {
        throw new ConflictException(
          'Member is already registered for this event',
        );
      }
    }

    // Determine initial status
    let initialStatus = dto.status || RegistrationStatus.PENDING;
    if (
      event.registrationSettings?.requireApproval &&
      initialStatus === RegistrationStatus.PENDING
    ) {
      initialStatus = RegistrationStatus.PENDING;
    } else if (!event.registrationSettings?.requireApproval) {
      initialStatus = RegistrationStatus.CONFIRMED;
    }

    const registration = new this.registrationModel({
      event: event._id,
      branch: event.branch,
      member: dto.memberId ? new Types.ObjectId(dto.memberId) : undefined,
      attendeeType: dto.attendeeType,
      attendeeInfo: dto.attendeeInfo,
      status: initialStatus,
      customFieldResponses: dto.customFieldResponses
        ? new Map(Object.entries(dto.customFieldResponses))
        : new Map(),
      notes: dto.notes,
      registeredAt: new Date(),
      confirmedAt:
        initialStatus === RegistrationStatus.CONFIRMED ? new Date() : undefined,
    });

    const savedReg = await registration.save();

    // Update event counts
    await this.updateEventCounts(eventId);

    return savedReg;
  }

  async updateRegistrationStatus(
    eventId: string,
    registrationId: string,
    dto: UpdateRegistrationStatusDto,
  ): Promise<EventRegistrationDocument> {
    const registration = await this.registrationModel.findOne({
      _id: registrationId,
      event: new Types.ObjectId(eventId),
    });

    if (!registration) {
      throw new NotFoundException('Registration not found');
    }

    registration.status = dto.status;
    if (dto.notes) {
      registration.notes = dto.notes;
    }

    // Set appropriate timestamps
    if (dto.status === RegistrationStatus.CONFIRMED) {
      registration.confirmedAt = new Date();
    } else if (dto.status === RegistrationStatus.CANCELLED) {
      registration.cancelledAt = new Date();
    }

    const savedReg = await registration.save();

    // Update event counts
    await this.updateEventCounts(eventId);

    return savedReg;
  }

  async updateRegistrationDetails(
    eventId: string,
    registrationId: string,
    dto: UpdateRegistrationDetailsDto,
  ): Promise<EventRegistrationDocument> {
    const registration = await this.registrationModel.findOne({
      _id: registrationId,
      event: new Types.ObjectId(eventId),
    });

    if (!registration) {
      throw new NotFoundException('Registration not found');
    }

    if (dto.firstName) registration.attendeeInfo.firstName = dto.firstName;
    if (dto.lastName) registration.attendeeInfo.lastName = dto.lastName;
    if (dto.email !== undefined) registration.attendeeInfo.email = dto.email;
    if (dto.phone !== undefined) registration.attendeeInfo.phone = dto.phone;
    if (dto.gender !== undefined) registration.attendeeInfo.gender = dto.gender;
    if (dto.notes !== undefined) registration.notes = dto.notes;
    if (dto.customFieldResponses !== undefined) {
      registration.customFieldResponses = dto.customFieldResponses as any;
    }

    return registration.save();
  }

  async deleteRegistration(
    eventId: string,
    registrationId: string,
  ): Promise<{ deleted: boolean }> {
    const result = await this.registrationModel.findOneAndDelete({
      _id: registrationId,
      event: new Types.ObjectId(eventId),
    });

    if (!result) {
      throw new NotFoundException('Registration not found');
    }

    await this.updateEventCounts(eventId);

    return { deleted: true };
  }

  async checkInAttendee(
    eventId: string,
    registrationId: string,
  ): Promise<EventRegistrationDocument> {
    const registration = await this.registrationModel.findOne({
      _id: registrationId,
      event: new Types.ObjectId(eventId),
    });

    if (!registration) {
      throw new NotFoundException('Registration not found');
    }

    if (registration.status === RegistrationStatus.CANCELLED) {
      throw new BadRequestException('Cannot check in a cancelled registration');
    }

    registration.status = RegistrationStatus.ATTENDED;
    registration.checkedInAt = new Date();

    const savedReg = await registration.save();

    // Update event counts
    await this.updateEventCounts(eventId);

    return savedReg;
  }

  async checkInByCode(
    eventId: string,
    checkInCode: string,
  ): Promise<EventRegistrationDocument> {
    const registration = await this.registrationModel.findOne({
      event: new Types.ObjectId(eventId),
      checkInCode,
    });

    if (!registration) {
      throw new NotFoundException(
        'Registration not found with this check-in code',
      );
    }

    return this.checkInAttendee(eventId, registration._id.toString());
  }

  // ========== PUBLIC REGISTRATION ==========

  async publicRegister(
    slug: string,
    dto: PublicRegistrationDto,
  ): Promise<EventRegistrationDocument> {
    const event = await this.findPublicBySlug(slug);

    // Check if event is published
    if (event.status !== EventStatus.PUBLISHED) {
      throw new BadRequestException('Event is not open for registration');
    }

    // Check if registration is open
    if (!event.registrationSettings?.isOpen) {
      throw new BadRequestException('Registration is closed for this event');
    }

    // Check registration deadline
    if (
      event.registrationSettings?.deadline &&
      new Date() > new Date(event.registrationSettings.deadline)
    ) {
      throw new BadRequestException('Registration deadline has passed');
    }

    // Check for duplicate by email only
    if (dto.email) {
      const existing = await this.registrationModel.findOne({
        event: event._id,
        'attendeeInfo.email': dto.email.toLowerCase(),
      });
      if (existing) {
        throw new ConflictException(
          `It looks like you've already registered for this event with this email. We can't wait to see you there!`,
        );
      }
    }

    // Check max attendees
    let initialStatus = RegistrationStatus.PENDING;
    if (event.registrationSettings?.maxAttendees) {
      const currentCount = await this.registrationModel.countDocuments({
        event: event._id,
        status: {
          $in: [RegistrationStatus.PENDING, RegistrationStatus.CONFIRMED],
        },
      });

      if (currentCount >= event.registrationSettings.maxAttendees) {
        if (event.registrationSettings.allowWaitlist) {
          initialStatus = RegistrationStatus.WAITLISTED;
        } else {
          throw new BadRequestException('Event is at full capacity');
        }
      }
    }

    // Determine status based on approval requirement
    if (
      !event.registrationSettings?.requireApproval &&
      initialStatus !== RegistrationStatus.WAITLISTED
    ) {
      initialStatus = RegistrationStatus.CONFIRMED;
    }

    let attendeeType = AttendeeType.VISITOR;
    const isMemberField = dto.customFieldResponses?.isMember;
    if (isMemberField && isMemberField.toLowerCase() === 'yes') {
      attendeeType = AttendeeType.MEMBER;
    } else if (dto.email && attendeeType === AttendeeType.VISITOR) {
      const existingMember = await this.memberModel
        .findOne({
          email: dto.email.toLowerCase(),
        })
        .select('_id')
        .lean();
      if (existingMember) {
        attendeeType = AttendeeType.MEMBER;
      }
    }

    const registration = new this.registrationModel({
      event: event._id,
      branch: event.branch,
      attendeeType,
      attendeeInfo: {
        firstName: dto.firstName,
        lastName: dto.lastName,
        email: dto.email?.toLowerCase(),
        phone: dto.phone,
        gender: dto.gender,
      },
      status: initialStatus,
      customFieldResponses: dto.customFieldResponses
        ? new Map(Object.entries(dto.customFieldResponses))
        : new Map(),
      registeredAt: new Date(),
      confirmedAt:
        initialStatus === RegistrationStatus.CONFIRMED ? new Date() : undefined,
    });

    const savedReg = await registration.save();

    // Update event counts
    await this.updateEventCounts(event._id.toString());

    // Queue confirmation email (fire-and-forget)
    if (dto.email) {
      this.emailQueue
        .add(JobType.EVENT_REGISTRATION_CONFIRMATION, {
          registrationId: savedReg._id.toString(),
          email: dto.email.toLowerCase(),
          firstName: dto.firstName,
          lastName: dto.lastName,
          eventTitle: event.title,
          eventDate: event.startDate,
          eventLocation: event.location?.name || '',
          checkInCode: savedReg.checkInCode,
          customFieldResponses: savedReg.customFieldResponses,
          confirmationTemplateId:
            event.registrationSettings?.confirmationTemplateId?.toString(),
          senderEmail: event.registrationSettings?.senderEmail,
          senderName: event.registrationSettings?.senderName,
          applicationUrl: this.buildApplicationUrl(
            event.registrationSettings?.applicationBaseUrl,
            savedReg.applicationToken,
          ),
        })
        .catch((err) => {
          this.logger.error(
            `Failed to queue registration email for ${dto.email}: ${err.message}`,
          );
        });
    }

    return savedReg;
  }

  // ========== PUBLIC APPLICATION FORM (per-registrant link) ==========

  /**
   * Build the public application form URL for a registrant. Uses the event's
   * configured `applicationBaseUrl`, falling back to the platform FRONTEND_URL.
   * Returns undefined when no base URL or token is available.
   */
  private buildApplicationUrl(
    applicationBaseUrl?: string,
    token?: string,
  ): string | undefined {
    if (!token) return undefined;
    const base = applicationBaseUrl || process.env.FRONTEND_URL || '';
    if (!base) return undefined;
    return `${base.replace(/\/+$/, '')}/apply/${token}`;
  }

  /**
   * Fetch the prefill data for a registrant's application form by their unique
   * token. Public — used to populate the one-pager application form.
   */
  async getApplicationByToken(token: string): Promise<{
    eventTitle: string;
    firstName: string;
    lastName: string;
    email?: string;
    phone?: string;
    gender?: string;
    alreadySubmitted: boolean;
    customFields: any[];
    customFieldResponses: Record<string, string>;
  }> {
    const registration = await this.registrationModel
      .findOne({ applicationToken: token })
      .lean();

    if (!registration) {
      throw new NotFoundException('Application link is invalid or has expired');
    }

    const event = await this.eventModel
      .findById(registration.event)
      .select('title registrationSettings.customFields')
      .lean();

    const responses = registration.customFieldResponses
      ? Object.fromEntries(
          registration.customFieldResponses instanceof Map
            ? registration.customFieldResponses
            : Object.entries(registration.customFieldResponses),
        )
      : {};

    return {
      eventTitle: event?.title || '',
      firstName: registration.attendeeInfo?.firstName || '',
      lastName: registration.attendeeInfo?.lastName || '',
      email: registration.attendeeInfo?.email,
      phone: registration.attendeeInfo?.phone,
      gender: registration.attendeeInfo?.gender,
      alreadySubmitted: !!registration.applicationSubmittedAt,
      customFields: event?.registrationSettings?.customFields || [],
      customFieldResponses: responses as Record<string, string>,
    };
  }

  /**
   * Submit (or update) the full application for an existing registration via
   * the registrant's unique token. Public — core attendee fields update
   * attendeeInfo; everything else is merged into customFieldResponses.
   */
  async submitApplicationByToken(
    token: string,
    dto: SubmitApplicationDto,
  ): Promise<EventRegistrationDocument> {
    const registration = await this.registrationModel.findOne({
      applicationToken: token,
    });

    if (!registration) {
      throw new NotFoundException('Application link is invalid or has expired');
    }

    // One-time use: once an application has been submitted, the link expires and
    // cannot be reused or edited.
    if (registration.applicationSubmittedAt) {
      throw new ConflictException(
        'This application has already been submitted. The link can no longer be used.',
      );
    }

    // Update core attendee fields when provided.
    if (dto.firstName) registration.attendeeInfo.firstName = dto.firstName;
    if (dto.lastName) registration.attendeeInfo.lastName = dto.lastName;
    if (dto.email)
      registration.attendeeInfo.email = dto.email.toLowerCase();
    if (dto.phone) registration.attendeeInfo.phone = dto.phone;
    if (dto.gender) registration.attendeeInfo.gender = dto.gender;

    // Merge remaining answers into the customFieldResponses map.
    if (dto.customFieldResponses) {
      const merged = new Map<string, string>(
        registration.customFieldResponses instanceof Map
          ? registration.customFieldResponses
          : Object.entries(registration.customFieldResponses || {}),
      );
      for (const [key, value] of Object.entries(dto.customFieldResponses)) {
        if (value !== undefined && value !== null) {
          merged.set(key, String(value));
        }
      }
      registration.customFieldResponses = merged;
    }

    // Only stamp the submission (and lock the link) on a final submit. A draft
    // save (submit === false) just persists progress so the applicant can
    // reopen the link later and continue from their last update.
    if (dto.submit !== false) {
      registration.applicationSubmittedAt = new Date();
    }

    return registration.save();
  }

  // ========== HELPER METHODS ==========

  private generateSlug(title: string): string {
    return title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
  }

  private async updateEventCounts(eventId: string): Promise<void> {
    const [registrationCount, confirmedCount, attendedCount] =
      await Promise.all([
        this.registrationModel.countDocuments({
          event: new Types.ObjectId(eventId),
          status: { $nin: [RegistrationStatus.CANCELLED] },
        }),
        this.registrationModel.countDocuments({
          event: new Types.ObjectId(eventId),
          status: RegistrationStatus.CONFIRMED,
        }),
        this.registrationModel.countDocuments({
          event: new Types.ObjectId(eventId),
          status: RegistrationStatus.ATTENDED,
        }),
      ]);

    await this.eventModel.findByIdAndUpdate(eventId, {
      registrationCount,
      confirmedCount,
      attendedCount,
    });
  }

  // Get event statistics
  async getEventStats(eventId: string): Promise<any> {
    const event = await this.findById(eventId);

    const [
      totalRegistrations,
      pendingCount,
      confirmedCount,
      waitlistedCount,
      attendedCount,
      cancelledCount,
      noShowCount,
      memberCount,
      visitorCount,
    ] = await Promise.all([
      this.registrationModel.countDocuments({ event: event._id }),
      this.registrationModel.countDocuments({
        event: event._id,
        status: RegistrationStatus.PENDING,
      }),
      this.registrationModel.countDocuments({
        event: event._id,
        status: RegistrationStatus.CONFIRMED,
      }),
      this.registrationModel.countDocuments({
        event: event._id,
        status: RegistrationStatus.WAITLISTED,
      }),
      this.registrationModel.countDocuments({
        event: event._id,
        status: RegistrationStatus.ATTENDED,
      }),
      this.registrationModel.countDocuments({
        event: event._id,
        status: RegistrationStatus.CANCELLED,
      }),
      this.registrationModel.countDocuments({
        event: event._id,
        status: RegistrationStatus.NO_SHOW,
      }),
      this.registrationModel.countDocuments({
        event: event._id,
        attendeeType: AttendeeType.MEMBER,
      }),
      this.registrationModel.countDocuments({
        event: event._id,
        attendeeType: AttendeeType.VISITOR,
      }),
    ]);

    return {
      totalRegistrations,
      byStatus: {
        pending: pendingCount,
        confirmed: confirmedCount,
        waitlisted: waitlistedCount,
        attended: attendedCount,
        cancelled: cancelledCount,
        noShow: noShowCount,
      },
      byType: {
        members: memberCount,
        visitors: visitorCount,
      },
      capacity: {
        max: event.registrationSettings?.maxAttendees || null,
        current: confirmedCount + pendingCount,
        available: event.registrationSettings?.maxAttendees
          ? event.registrationSettings.maxAttendees -
            (confirmedCount + pendingCount)
          : null,
      },
    };
  }

  // ========== SESSION MANAGEMENT ==========

  /** Resolve allow-list emails to registration ids for a restricted session. */
  private async resolveAllowedRegistrations(
    eventId: Types.ObjectId,
    emails?: string[],
  ): Promise<Types.ObjectId[]> {
    if (!emails?.length) return [];
    const esc = (e: string) => e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const patterns = emails
      .map((e) => e.trim())
      .filter(Boolean)
      .map((e) => new RegExp(`^${esc(e)}$`, 'i'));
    if (!patterns.length) return [];
    const regs = await this.registrationModel
      .find({ event: eventId, 'attendeeInfo.email': { $in: patterns } })
      .select('_id')
      .limit(10000)
      .lean();
    return regs.map((r) => r._id as Types.ObjectId);
  }

  async createSession(dto: CreateSessionDto): Promise<EventSessionDocument> {
    const event = await this.eventModel.findById(dto.event);
    if (!event) {
      throw new NotFoundException(`Event with ID ${dto.event} not found`);
    }

    const allowedRegistrations =
      dto.visibility === 'restricted'
        ? await this.resolveAllowedRegistrations(
            event._id as Types.ObjectId,
            dto.allowedEmails,
          )
        : [];

    // Generate IDs for learning objectives and resources
    const learningObjectives = dto.learningObjectives?.map((obj, index) => ({
      ...obj,
      id: obj.id || `obj-${Date.now()}-${index}`,
    }));

    const resources = dto.resources?.map((res, index) => ({
      ...res,
      id: res.id || `res-${Date.now()}-${index}`,
    }));

    // Calculate duration if not provided. Robustly parse "7:00 PM" / "7:00PM"
    // / "19:00" — the old naive split produced NaN for AM/PM times, which
    // Mongoose then rejected on save (500).
    let durationMinutes = dto.durationMinutes;
    if (!durationMinutes && dto.startTime && dto.endTime) {
      const toMinutes = (t: string): number | null => {
        const m = /^\s*(\d{1,2}):(\d{2})\s*(am|pm)?/i.exec(t);
        if (!m) return null;
        let h = Number(m[1]);
        const min = Number(m[2]);
        const mer = m[3]?.toLowerCase();
        if (mer === 'pm' && h < 12) h += 12;
        if (mer === 'am' && h === 12) h = 0;
        return h * 60 + min;
      };
      const s = toMinutes(dto.startTime);
      const e = toMinutes(dto.endTime);
      if (s != null && e != null) durationMinutes = e - s;
    }
    // Never persist a NaN/invalid duration (Mongoose casts NaN → 500).
    if (durationMinutes != null && !Number.isFinite(durationMinutes)) {
      durationMinutes = undefined;
    }

    const session = new this.sessionModel({
      ...dto,
      event: event._id,
      branch: event.branch,
      learningObjectives,
      resources,
      durationMinutes,
      visibility: dto.visibility === 'restricted' ? 'restricted' : 'all',
      allowedRegistrations,
      facilitators: dto.facilitators?.map((f) => ({
        member: new Types.ObjectId(f.member),
        role: f.role,
      })),
    });

    const savedSession = await session.save();

    // Update event session count
    await this.updateEventSessionCount(event._id.toString());

    return savedSession;
  }

  async getSessions(
    eventId: string,
    searchDto: SessionSearchDto,
  ): Promise<PaginatedResult<EventSessionDocument>> {
    const event = await this.eventModel.findById(eventId);
    if (!event) {
      throw new NotFoundException(`Event with ID ${eventId} not found`);
    }

    const {
      page = 1,
      limit = 20,
      sessionType,
      status,
      dateFrom,
      dateTo,
      facilitator,
    } = searchDto;

    const filter: FilterQuery<EventSessionDocument> = { event: event._id };

    if (sessionType) {
      filter.sessionType = sessionType;
    }

    if (status) {
      filter.status = status;
    }

    if (dateFrom || dateTo) {
      filter.date = {};
      if (dateFrom) filter.date.$gte = new Date(dateFrom);
      if (dateTo) filter.date.$lte = new Date(dateTo);
    }

    if (facilitator) {
      filter['facilitators.member'] = new Types.ObjectId(facilitator);
    }

    const skip = (page - 1) * limit;

    const [data, total] = await Promise.all([
      this.sessionModel
        .find(filter)
        .populate('facilitators.member', 'firstName lastName email')
        // Emails of the restricted allow-list, so the editor can prefill who
        // already has access (not just the count).
        .populate('allowedRegistrations', 'attendeeInfo.email')
        .sort({ order: 1, date: 1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.sessionModel.countDocuments(filter),
    ]);

    return createPaginatedResult(data, total, page, limit);
  }

  async getSessionById(sessionId: string): Promise<EventSessionDocument> {
    const session = await this.sessionModel
      .findById(sessionId)
      .populate('event', 'title type status')
      .populate('facilitators.member', 'firstName lastName email phone')
      .exec();

    if (!session) {
      throw new NotFoundException(`Session with ID ${sessionId} not found`);
    }

    return session;
  }

  async updateSession(
    sessionId: string,
    dto: UpdateSessionDto,
  ): Promise<EventSessionDocument> {
    const session = await this.sessionModel.findById(sessionId);
    if (!session) {
      throw new NotFoundException(`Session with ID ${sessionId} not found`);
    }

    // Transform facilitators if provided
    if (dto.facilitators) {
      (dto as any).facilitators = dto.facilitators.map((f) => ({
        member: new Types.ObjectId(f.member),
        role: f.role,
      }));
    }

    // Resolve allow-list emails → registration ids when visibility/allow-list
    // is being edited. Switching to 'all' clears the list; providing emails
    // replaces it; leaving emails out (while restricted) keeps the existing
    // list so an edit doesn't accidentally wipe access.
    if (dto.visibility === 'all') {
      (dto as any).allowedRegistrations = [];
    } else if (dto.allowedEmails !== undefined) {
      (dto as any).allowedRegistrations = await this.resolveAllowedRegistrations(
        session.event as Types.ObjectId,
        dto.allowedEmails,
      );
    }
    delete (dto as any).allowedEmails;

    Object.assign(session, dto);
    const savedSession = await session.save();

    // Update counts if status changed to completed
    if (dto.status === SessionStatus.COMPLETED) {
      await this.updateEventSessionCount(session.event.toString());
    }

    return savedSession;
  }

  async deleteSession(sessionId: string): Promise<void> {
    const session = await this.sessionModel.findById(sessionId);
    if (!session) {
      throw new NotFoundException(`Session with ID ${sessionId} not found`);
    }

    // Delete all session attendance records
    await this.sessionAttendanceModel.deleteMany({ session: session._id });

    const eventId = session.event.toString();
    await this.sessionModel.findByIdAndDelete(sessionId);

    // Update event session count
    await this.updateEventSessionCount(eventId);
  }

  // ========== SESSION ATTENDANCE ==========

  async recordSessionAttendance(
    sessionId: string,
    dto: RecordSessionAttendanceDto,
  ): Promise<SessionAttendanceDocument> {
    const session = await this.sessionModel.findById(sessionId);
    if (!session) {
      throw new NotFoundException(`Session with ID ${sessionId} not found`);
    }

    const registration = await this.registrationModel.findById(
      dto.registrationId,
    );
    if (!registration) {
      throw new NotFoundException(
        `Registration with ID ${dto.registrationId} not found`,
      );
    }

    // Calculate late minutes if checking in
    let lateByMinutes = dto.lateByMinutes || 0;
    if (dto.checkInTime && session.startTime) {
      const checkIn = new Date(dto.checkInTime);
      const sessionDate = new Date(session.date);
      const [startH, startM] = session.startTime.split(':').map(Number);
      sessionDate.setHours(startH, startM, 0, 0);

      const diffMs = checkIn.getTime() - sessionDate.getTime();
      lateByMinutes = Math.max(0, Math.floor(diffMs / 60000));
    }

    // Determine status based on late arrival threshold
    let status = dto.status;
    if (
      status === SessionAttendanceStatus.PRESENT &&
      lateByMinutes >
        (session.attendanceConfig?.lateArrivalThresholdMinutes || 15)
    ) {
      status = SessionAttendanceStatus.LATE;
    }

    // Check if attendance record already exists
    let attendance = await this.sessionAttendanceModel.findOne({
      session: session._id,
      registration: registration._id,
    });

    if (attendance) {
      // Update existing record
      attendance.status = status;
      attendance.checkInTime = dto.checkInTime
        ? new Date(dto.checkInTime)
        : attendance.checkInTime;
      attendance.checkOutTime = dto.checkOutTime
        ? new Date(dto.checkOutTime)
        : attendance.checkOutTime;
      attendance.lateByMinutes = lateByMinutes;
      if (dto.facilitatorNotes)
        attendance.facilitatorNotes = dto.facilitatorNotes;
    } else {
      // Create new record
      attendance = new this.sessionAttendanceModel({
        event: session.event,
        session: session._id,
        registration: registration._id,
        branch: session.branch,
        member: registration.member,
        status,
        checkInTime: dto.checkInTime ? new Date(dto.checkInTime) : new Date(),
        checkOutTime: dto.checkOutTime ? new Date(dto.checkOutTime) : undefined,
        lateByMinutes,
        facilitatorNotes: dto.facilitatorNotes,
        recordedAt: new Date(),
      });
    }

    const savedAttendance = await attendance.save();

    // Update session attendance counts
    await this.updateSessionAttendanceCounts(sessionId);

    return savedAttendance;
  }

  async bulkRecordAttendance(
    sessionId: string,
    dto: BulkRecordAttendanceDto,
  ): Promise<SessionAttendanceDocument[]> {
    const results: SessionAttendanceDocument[] = [];

    for (const attendance of dto.attendances) {
      const result = await this.recordSessionAttendance(sessionId, attendance);
      results.push(result);
    }

    return results;
  }

  async recordAssessmentResult(
    sessionId: string,
    dto: RecordAssessmentResultDto,
  ): Promise<SessionAttendanceDocument> {
    const session = await this.sessionModel.findById(sessionId);
    if (!session) {
      throw new NotFoundException(`Session with ID ${sessionId} not found`);
    }

    if (!session.assessment?.hasAssessment) {
      throw new BadRequestException('This session does not have an assessment');
    }

    const attendance = await this.sessionAttendanceModel.findOne({
      session: session._id,
      registration: new Types.ObjectId(dto.registrationId),
    });

    if (!attendance) {
      throw new NotFoundException(
        'Attendance record not found for this registration',
      );
    }

    const percentage = (dto.score / dto.maxScore) * 100;
    const passed = session.assessment.passingScore
      ? percentage >= session.assessment.passingScore
      : true;

    attendance.assessmentResult = {
      score: dto.score,
      maxScore: dto.maxScore,
      percentage,
      passed,
      attemptNumber: dto.attemptNumber || 1,
      submittedAt: new Date(),
      feedback: dto.feedback,
    };

    return attendance.save();
  }

  async getSessionAttendance(
    sessionId: string,
  ): Promise<SessionAttendanceDocument[]> {
    const session = await this.sessionModel.findById(sessionId);
    if (!session) {
      throw new NotFoundException(`Session with ID ${sessionId} not found`);
    }

    return this.sessionAttendanceModel
      .find({ session: session._id })
      .populate('registration', 'attendeeInfo attendeeType checkInCode')
      .populate('member', 'firstName lastName email')
      .sort({ createdAt: -1 })
      .limit(10000)
      .exec();
  }

  // ========== ANALYTICS METHODS ==========

  async getOverviewStats(
    branchId: string,
    queryDto: EventAnalyticsQueryDto,
  ): Promise<EventOverviewStatsDto> {
    const filter: FilterQuery<EventDocument> = {
      branch: new Types.ObjectId(branchId),
    };

    if (queryDto.startDate || queryDto.endDate) {
      filter.startDate = {};
      if (queryDto.startDate)
        filter.startDate.$gte = new Date(queryDto.startDate);
      if (queryDto.endDate) filter.startDate.$lte = new Date(queryDto.endDate);
    }

    if (queryDto.eventType) {
      filter.type = queryDto.eventType;
    }

    const now = new Date();

    const [
      totalEvents,
      publishedEvents,
      completedEvents,
      upcomingEvents,
      totalTrainingEvents,
      totalCertificationsIssued,
    ] = await Promise.all([
      this.eventModel.countDocuments(filter),
      this.eventModel.countDocuments({
        ...filter,
        status: EventStatus.PUBLISHED,
      }),
      this.eventModel.countDocuments({
        ...filter,
        status: EventStatus.COMPLETED,
      }),
      this.eventModel.countDocuments({ ...filter, startDate: { $gt: now } }),
      this.eventModel.countDocuments({ ...filter, type: EventType.TRAINING }),
      this.eventModel
        .aggregate([
          { $match: filter },
          { $group: { _id: null, total: { $sum: '$certifiedCount' } } },
        ])
        .then((r) => r[0]?.total || 0),
    ]);

    // Get registration and attendance totals
    const eventIds = await this.eventModel.find(filter).distinct('_id');

    const [totalRegistrations, totalAttendees] = await Promise.all([
      this.registrationModel.countDocuments({
        event: { $in: eventIds },
        status: { $nin: [RegistrationStatus.CANCELLED] },
      }),
      this.registrationModel.countDocuments({
        event: { $in: eventIds },
        status: RegistrationStatus.ATTENDED,
      }),
    ]);

    const averageAttendanceRate =
      totalRegistrations > 0
        ? Math.round((totalAttendees / totalRegistrations) * 100)
        : 0;

    return {
      totalEvents,
      publishedEvents,
      completedEvents,
      upcomingEvents,
      totalRegistrations,
      totalAttendees,
      averageAttendanceRate,
      totalTrainingEvents,
      totalCertificationsIssued,
    };
  }

  async getEventAnalytics(eventId: string): Promise<FullEventAnalyticsDto> {
    const event = await this.findById(eventId);

    const registrations = await this.getRegistrationAnalytics(eventId);

    let sessions: SessionAnalyticsDto | undefined;
    let completion: TrainingCompletionSummaryDto | undefined;
    let attendeeProgress: AttendeeProgressDto[] | undefined;

    // Only get session/training analytics for training events
    if (
      event.type === EventType.TRAINING &&
      event.trainingConfig?.hasMultipleSessions
    ) {
      sessions = await this.getSessionAnalytics(eventId);
      completion = await this.getTrainingCompletionSummary(eventId);
      attendeeProgress = await this.getAttendeeProgress(eventId);
    }

    return {
      eventId: event._id.toString(),
      eventTitle: event.title,
      eventType: event.type,
      status: event.status,
      registrations,
      sessions,
      completion,
      attendeeProgress,
    };
  }

  async getRegistrationAnalytics(
    eventId: string,
  ): Promise<RegistrationAnalyticsDto> {
    const event = await this.eventModel.findById(eventId);
    if (!event) {
      throw new NotFoundException(`Event with ID ${eventId} not found`);
    }

    const [
      totalRegistrations,
      confirmedRegistrations,
      pendingRegistrations,
      cancelledRegistrations,
      waitlistedRegistrations,
      attendedRegistrations,
      noShowRegistrations,
      memberRegistrations,
      visitorRegistrations,
    ] = await Promise.all([
      this.registrationModel.countDocuments({ event: event._id }),
      this.registrationModel.countDocuments({
        event: event._id,
        status: RegistrationStatus.CONFIRMED,
      }),
      this.registrationModel.countDocuments({
        event: event._id,
        status: RegistrationStatus.PENDING,
      }),
      this.registrationModel.countDocuments({
        event: event._id,
        status: RegistrationStatus.CANCELLED,
      }),
      this.registrationModel.countDocuments({
        event: event._id,
        status: RegistrationStatus.WAITLISTED,
      }),
      this.registrationModel.countDocuments({
        event: event._id,
        status: RegistrationStatus.ATTENDED,
      }),
      this.registrationModel.countDocuments({
        event: event._id,
        status: RegistrationStatus.NO_SHOW,
      }),
      this.registrationModel.countDocuments({
        event: event._id,
        attendeeType: AttendeeType.MEMBER,
      }),
      this.registrationModel.countDocuments({
        event: event._id,
        attendeeType: AttendeeType.VISITOR,
      }),
    ]);

    // Get registrations by day
    const registrationsByDay = await this.registrationModel.aggregate([
      { $match: { event: event._id } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$registeredAt' } },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
      { $project: { date: '$_id', count: 1, _id: 0 } },
    ]);

    const activeRegistrations = confirmedRegistrations + pendingRegistrations;
    const conversionRate =
      activeRegistrations > 0
        ? Math.round((attendedRegistrations / activeRegistrations) * 100)
        : 0;

    // Aggregate the custom-field responses we surface on dashboards: school
    // distribution and "how did you hear about us".
    const cfrRegistrations = await this.registrationModel
      .find({ event: event._id })
      .select('customFieldResponses')
      .limit(10000)
      .lean();
    const schoolDistribution = buildDistribution(
      cfrRegistrations,
      SCHOOL_FIELD_KEYS,
      SCHOOL_ALIASES,
    ).distribution;
    const heardAboutDistribution = buildDistribution(
      cfrRegistrations,
      HEARD_ABOUT_FIELD_KEYS,
      HEARD_ABOUT_ALIASES,
    ).distribution;

    return {
      totalRegistrations,
      confirmedRegistrations,
      pendingRegistrations,
      cancelledRegistrations,
      waitlistedRegistrations,
      attendedRegistrations,
      noShowRegistrations,
      memberRegistrations,
      visitorRegistrations,
      conversionRate,
      registrationsByDay,
      // "Source" mirrors the referral breakdown so the existing field carries
      // real data rather than a placeholder.
      registrationsBySource: heardAboutDistribution.map((d) => ({
        source: d.value,
        count: d.count,
      })),
      schoolDistribution,
      heardAboutDistribution,
    };
  }

  async getSessionAnalytics(eventId: string): Promise<SessionAnalyticsDto> {
    const event = await this.eventModel.findById(eventId);
    if (!event) {
      throw new NotFoundException(`Event with ID ${eventId} not found`);
    }

    const sessions = await this.sessionModel.find({ event: event._id }).limit(500);
    const totalSessions = sessions.length;
    const completedSessions = sessions.filter(
      (s) => s.status === SessionStatus.COMPLETED,
    ).length;
    const upcomingSessions = sessions.filter(
      (s) => s.status === SessionStatus.SCHEDULED,
    ).length;

    // Get attendance data per session
    const attendanceBySession = await Promise.all(
      sessions.map(async (session) => {
        const [present, late, absent, excused] = await Promise.all([
          this.sessionAttendanceModel.countDocuments({
            session: session._id,
            status: SessionAttendanceStatus.PRESENT,
          }),
          this.sessionAttendanceModel.countDocuments({
            session: session._id,
            status: SessionAttendanceStatus.LATE,
          }),
          this.sessionAttendanceModel.countDocuments({
            session: session._id,
            status: SessionAttendanceStatus.ABSENT,
          }),
          this.sessionAttendanceModel.countDocuments({
            session: session._id,
            status: SessionAttendanceStatus.EXCUSED,
          }),
        ]);

        const total = present + late + absent + excused;
        const attendanceRate =
          total > 0 ? Math.round(((present + late) / total) * 100) : 0;

        return {
          sessionId: session._id.toString(),
          sessionTitle: session.title,
          date: session.date.toISOString(),
          present,
          late,
          absent,
          excused,
          attendanceRate,
        };
      }),
    );

    // Calculate averages
    const totalAttendanceRates = attendanceBySession.reduce(
      (sum, s) => sum + s.attendanceRate,
      0,
    );
    const averageAttendancePerSession =
      totalSessions > 0 ? Math.round(totalAttendanceRates / totalSessions) : 0;

    const totalLateCount = attendanceBySession.reduce(
      (sum, s) => sum + s.late,
      0,
    );
    const totalAttendeeCount = attendanceBySession.reduce(
      (sum, s) => sum + s.present + s.late + s.absent + s.excused,
      0,
    );
    const averageLateArrivalPercentage =
      totalAttendeeCount > 0
        ? Math.round((totalLateCount / totalAttendeeCount) * 100)
        : 0;

    // Get assessment results for sessions with assessments
    const sessionsWithAssessment = sessions.filter(
      (s) => s.assessment?.hasAssessment,
    );
    const assessmentResults = await Promise.all(
      sessionsWithAssessment.map(async (session) => {
        const results = await this.sessionAttendanceModel.find({
          session: session._id,
          'assessmentResult.score': { $exists: true },
        }).limit(10000);

        const totalAttempts = results.length;
        const passed = results.filter((r) => r.assessmentResult?.passed).length;
        const avgScore =
          totalAttempts > 0
            ? results.reduce(
                (sum, r) => sum + (r.assessmentResult?.percentage || 0),
                0,
              ) / totalAttempts
            : 0;

        return {
          sessionId: session._id.toString(),
          sessionTitle: session.title,
          averageScore: Math.round(avgScore),
          passRate:
            totalAttempts > 0 ? Math.round((passed / totalAttempts) * 100) : 0,
          totalAttempts,
        };
      }),
    );

    return {
      totalSessions,
      completedSessions,
      upcomingSessions,
      averageAttendancePerSession,
      averageLateArrivalPercentage,
      attendanceBySession,
      assessmentResults,
    };
  }

  async getTrainingCompletionSummary(
    eventId: string,
  ): Promise<TrainingCompletionSummaryDto> {
    const event = await this.findById(eventId);

    const registrations = await this.registrationModel.find({
      event: event._id,
      status: { $nin: [RegistrationStatus.CANCELLED] },
    }).limit(10000);

    const totalEnrolled = registrations.length;
    const sessions = await this.sessionModel.find({ event: event._id }).limit(500);
    const totalRequiredSessions = event.trainingConfig?.requireAllSessions
      ? sessions.length
      : Math.ceil(
          (sessions.length *
            (event.trainingConfig?.minimumAttendancePercentage || 80)) /
            100,
        );

    let totalCompleted = 0;
    let totalCertified = 0;
    let totalInProgress = 0;
    let totalDropped = 0;

    for (const registration of registrations) {
      const attendanceRecords = await this.sessionAttendanceModel.find({
        registration: registration._id,
        status: {
          $in: [SessionAttendanceStatus.PRESENT, SessionAttendanceStatus.LATE],
        },
      }).limit(500);

      const sessionsAttended = attendanceRecords.length;
      const attendancePercentage =
        sessions.length > 0 ? (sessionsAttended / sessions.length) * 100 : 0;

      if (
        attendancePercentage >=
        (event.trainingConfig?.minimumAttendancePercentage || 80)
      ) {
        totalCompleted++;
        // Check certification (simplified - can be enhanced)
        if (event.trainingConfig?.hasCertification) {
          totalCertified++;
        }
      } else if (registration.status === RegistrationStatus.NO_SHOW) {
        totalDropped++;
      } else {
        totalInProgress++;
      }
    }

    const completionRate =
      totalEnrolled > 0
        ? Math.round((totalCompleted / totalEnrolled) * 100)
        : 0;
    const certificationRate =
      totalEnrolled > 0
        ? Math.round((totalCertified / totalEnrolled) * 100)
        : 0;

    return {
      totalEnrolled,
      totalCompleted,
      totalCertified,
      totalInProgress,
      totalDropped,
      completionRate,
      certificationRate,
      averageCompletionTime: 0, // Would need tracking of completion dates
      completionByRequirement: [], // Can be enhanced with requirement tracking
    };
  }

  async getAttendeeProgress(eventId: string): Promise<AttendeeProgressDto[]> {
    const event = await this.findById(eventId);

    const registrations = await this.registrationModel
      .find({
        event: event._id,
        status: { $nin: [RegistrationStatus.CANCELLED] },
      })
      .populate('member', 'firstName lastName email')
      .limit(10000);

    const sessions = await this.sessionModel.find({ event: event._id }).limit(500);
    const totalSessionsRequired = sessions.length;

    // Count total learning objectives across all sessions
    const totalObjectives = sessions.reduce(
      (sum, s) => sum + (s.learningObjectives?.length || 0),
      0,
    );

    const progressList: AttendeeProgressDto[] = [];

    for (const registration of registrations) {
      const attendanceRecords = await this.sessionAttendanceModel
        .find({ registration: registration._id })
        .populate('session', 'title date')
        .limit(500);

      const sessionsAttended = attendanceRecords.filter(
        (a) =>
          a.status === SessionAttendanceStatus.PRESENT ||
          a.status === SessionAttendanceStatus.LATE,
      ).length;

      const assessmentScores = attendanceRecords
        .filter((a) => a.assessmentResult?.score !== undefined)
        .map((a) => a.assessmentResult!);

      const avgScore =
        assessmentScores.length > 0
          ? assessmentScores.reduce((sum, a) => sum + a.percentage, 0) /
            assessmentScores.length
          : 0;

      const assessmentsPassed = assessmentScores.filter((a) => a.passed).length;
      const assessmentsFailed = assessmentScores.filter(
        (a) => !a.passed,
      ).length;

      const objectivesCompleted = attendanceRecords.reduce(
        (sum, a) =>
          sum +
          (a.objectivesCompletion?.filter((o) => o.completed).length || 0),
        0,
      );

      const attendancePercentage =
        totalSessionsRequired > 0
          ? Math.round((sessionsAttended / totalSessionsRequired) * 100)
          : 0;

      const overallProgress = Math.round(
        attendancePercentage * 0.6 + // 60% weight for attendance
          avgScore * 0.4, // 40% weight for assessments
      );

      const isCompleted =
        attendancePercentage >=
        (event.trainingConfig?.minimumAttendancePercentage || 80);
      const isCertified = isCompleted && event.trainingConfig?.hasCertification;

      const attendeeName = registration.member
        ? `${(registration.member as any).firstName} ${(registration.member as any).lastName}`
        : `${registration.attendeeInfo.firstName} ${registration.attendeeInfo.lastName}`;

      const attendeeEmail = registration.member
        ? (registration.member as any).email
        : registration.attendeeInfo.email;

      progressList.push({
        registrationId: registration._id.toString(),
        attendeeName,
        attendeeEmail: attendeeEmail || '',
        attendeeType: registration.attendeeType,
        memberId: registration.member?.toString(),
        totalSessionsAttended: sessionsAttended,
        totalSessionsRequired,
        attendancePercentage,
        averageAssessmentScore: Math.round(avgScore),
        assessmentsPassed,
        assessmentsFailed,
        objectivesCompleted,
        totalObjectives,
        overallProgress,
        isCompleted,
        isCertified: isCertified || false,
        sessionDetails: attendanceRecords.map((a) => ({
          sessionId: a.session.toString(),
          sessionTitle: (a.session as any)?.title || '',
          date: a.checkInTime?.toISOString() || '',
          status: a.status,
          assessmentScore: a.assessmentResult?.score,
          assessmentPassed: a.assessmentResult?.passed,
        })),
      });
    }

    return progressList;
  }

  // ========== PRIVATE HELPER METHODS ==========

  private async updateEventSessionCount(eventId: string): Promise<void> {
    const [sessionCount, completedSessionCount] = await Promise.all([
      this.sessionModel.countDocuments({ event: new Types.ObjectId(eventId) }),
      this.sessionModel.countDocuments({
        event: new Types.ObjectId(eventId),
        status: SessionStatus.COMPLETED,
      }),
    ]);

    await this.eventModel.findByIdAndUpdate(eventId, {
      sessionCount,
      completedSessionCount,
    });
  }

  private async updateSessionAttendanceCounts(
    sessionId: string,
  ): Promise<void> {
    const [attendanceCount, lateCount, absentCount] = await Promise.all([
      this.sessionAttendanceModel.countDocuments({
        session: new Types.ObjectId(sessionId),
        status: SessionAttendanceStatus.PRESENT,
      }),
      this.sessionAttendanceModel.countDocuments({
        session: new Types.ObjectId(sessionId),
        status: SessionAttendanceStatus.LATE,
      }),
      this.sessionAttendanceModel.countDocuments({
        session: new Types.ObjectId(sessionId),
        status: SessionAttendanceStatus.ABSENT,
      }),
    ]);

    await this.sessionModel.findByIdAndUpdate(sessionId, {
      attendanceCount,
      lateCount,
      absentCount,
    });
  }

  // ========== ENHANCED ANALYTICS METHODS ==========

  async getAttendanceTrends(
    branchId: string,
    queryDto: TrendAnalyticsQueryDto,
  ): Promise<AttendanceTrendDto> {
    const { startDate, endDate, period = 'weekly', eventType } = queryDto;

    const filter: FilterQuery<EventDocument> = {
      branch: new Types.ObjectId(branchId),
    };

    if (startDate || endDate) {
      filter.startDate = {};
      if (startDate) filter.startDate.$gte = new Date(startDate);
      if (endDate) filter.startDate.$lte = new Date(endDate);
    }

    if (eventType) {
      filter.type = eventType;
    }

    // Get events in range
    const events = await this.eventModel.find(filter).sort({ startDate: 1 }).limit(1000);
    const eventIds = events.map((e) => e._id);

    // Get all registrations for these events
    const registrations = await this.registrationModel.find({
      event: { $in: eventIds },
    }).limit(50000);

    // Group by period
    const groupedTrends: Map<
      string,
      { registrations: number; attendees: number; noShows: number }
    > = new Map();

    for (const event of events) {
      let periodKey: string;
      const eventDate = new Date(event.startDate);

      if (period === 'daily') {
        periodKey = eventDate.toISOString().split('T')[0];
      } else if (period === 'weekly') {
        const weekStart = new Date(eventDate);
        weekStart.setDate(eventDate.getDate() - eventDate.getDay());
        periodKey = weekStart.toISOString().split('T')[0];
      } else {
        periodKey = `${eventDate.getFullYear()}-${String(eventDate.getMonth() + 1).padStart(2, '0')}`;
      }

      if (!groupedTrends.has(periodKey)) {
        groupedTrends.set(periodKey, {
          registrations: 0,
          attendees: 0,
          noShows: 0,
        });
      }

      const eventRegs = registrations.filter(
        (r) => r.event.toString() === event._id.toString(),
      );
      const current = groupedTrends.get(periodKey)!;

      current.registrations += eventRegs.filter(
        (r) => r.status !== RegistrationStatus.CANCELLED,
      ).length;
      current.attendees += eventRegs.filter(
        (r) => r.status === RegistrationStatus.ATTENDED,
      ).length;
      current.noShows += eventRegs.filter(
        (r) => r.status === RegistrationStatus.NO_SHOW,
      ).length;
    }

    const trends = Array.from(groupedTrends.entries()).map(([date, data]) => ({
      date,
      registrations: data.registrations,
      attendees: data.attendees,
      noShows: data.noShows,
      attendanceRate:
        data.registrations > 0
          ? Math.round((data.attendees / data.registrations) * 100)
          : 0,
    }));

    // Calculate summary stats
    const totalAttendees = trends.reduce((sum, t) => sum + t.attendees, 0);
    const totalRegistrations = trends.reduce(
      (sum, t) => sum + t.registrations,
      0,
    );
    const averageAttendanceRate =
      totalRegistrations > 0
        ? Math.round((totalAttendees / totalRegistrations) * 100)
        : 0;

    const peakTrend = trends.reduce(
      (max, t) => (t.attendees > max.attendees ? t : max),
      trends[0] || { date: '', attendees: 0 },
    );
    const lowestTrend = trends.reduce(
      (min, t) => (t.attendees < min.attendees ? t : min),
      trends[0] || { date: '', attendees: 0 },
    );

    // Calculate growth rate (first vs last period)
    let growthRate = 0;
    if (trends.length >= 2) {
      const first = trends[0].attendees;
      const last = trends[trends.length - 1].attendees;
      growthRate = first > 0 ? Math.round(((last - first) / first) * 100) : 0;
    }

    return {
      period,
      trends,
      averageAttendanceRate,
      peakAttendanceDate: peakTrend?.date || '',
      peakAttendanceCount: peakTrend?.attendees || 0,
      lowestAttendanceDate: lowestTrend?.date || '',
      lowestAttendanceCount: lowestTrend?.attendees || 0,
      growthRate,
    };
  }

  async getRegistrationFunnel(eventId: string): Promise<RegistrationFunnelDto> {
    const event = await this.findById(eventId);

    const registrations = await this.registrationModel.find({
      event: event._id,
    }).limit(10000);

    // Calculate funnel stages
    const total = registrations.length;
    const confirmed = registrations.filter((r) =>
      [RegistrationStatus.CONFIRMED, RegistrationStatus.ATTENDED].includes(
        r.status,
      ),
    ).length;
    const attended = registrations.filter(
      (r) => r.status === RegistrationStatus.ATTENDED,
    ).length;
    const cancelled = registrations.filter(
      (r) => r.status === RegistrationStatus.CANCELLED,
    ).length;
    const waitlisted = registrations.filter(
      (r) => r.status === RegistrationStatus.WAITLISTED,
    ).length;
    const noShow = registrations.filter(
      (r) => r.status === RegistrationStatus.NO_SHOW,
    ).length;

    const stages = [
      {
        stage: 'Registered',
        count: total,
        percentage: 100,
        dropOffRate: 0,
      },
      {
        stage: 'Confirmed',
        count: confirmed,
        percentage: total > 0 ? Math.round((confirmed / total) * 100) : 0,
        dropOffRate:
          total > 0
            ? Math.round(((total - confirmed - waitlisted) / total) * 100)
            : 0,
      },
      {
        stage: 'Attended',
        count: attended,
        percentage: total > 0 ? Math.round((attended / total) * 100) : 0,
        dropOffRate:
          confirmed > 0
            ? Math.round(((confirmed - attended) / confirmed) * 100)
            : 0,
      },
    ];

    // Calculate time metrics
    const confirmedRegs = registrations.filter((r) => r.confirmedAt);
    const avgTimeToConfirmation =
      confirmedRegs.length > 0
        ? confirmedRegs.reduce((sum, r) => {
            const diff =
              new Date(r.confirmedAt!).getTime() -
              new Date(r.registeredAt).getTime();
            return sum + diff;
          }, 0) /
          confirmedRegs.length /
          (1000 * 60 * 60) // Convert to hours
        : 0;

    const checkedInRegs = registrations.filter((r) => r.checkedInAt);
    const avgTimeToCheckIn =
      checkedInRegs.length > 0
        ? checkedInRegs.reduce((sum, r) => {
            const diff =
              new Date(r.checkedInAt!).getTime() -
              new Date(r.registeredAt).getTime();
            return sum + diff;
          }, 0) /
          checkedInRegs.length /
          (1000 * 60 * 60) // Convert to hours
        : 0;

    // Find peak registration patterns
    const hourCounts = new Map<number, number>();
    const dayCounts = new Map<string, number>();

    for (const reg of registrations) {
      const date = new Date(reg.registeredAt);
      const hour = date.getHours();
      const dayOfWeek = date.toLocaleDateString('en-US', { weekday: 'long' });

      hourCounts.set(hour, (hourCounts.get(hour) || 0) + 1);
      dayCounts.set(dayOfWeek, (dayCounts.get(dayOfWeek) || 0) + 1);
    }

    let peakHour = 0;
    let peakHourCount = 0;
    hourCounts.forEach((count, hour) => {
      if (count > peakHourCount) {
        peakHour = hour;
        peakHourCount = count;
      }
    });

    let peakDay = 'Monday';
    let peakDayCount = 0;
    dayCounts.forEach((count, day) => {
      if (count > peakDayCount) {
        peakDay = day;
        peakDayCount = count;
      }
    });

    return {
      eventId: event._id.toString(),
      stages,
      overallConversionRate:
        total > 0 ? Math.round((attended / total) * 100) : 0,
      averageTimeToConfirmation: Math.round(avgTimeToConfirmation * 10) / 10,
      averageTimeToCheckIn: Math.round(avgTimeToCheckIn * 10) / 10,
      peakRegistrationHour: peakHour,
      peakRegistrationDay: peakDay,
    };
  }

  async getCheckInAnalytics(eventId: string): Promise<CheckInAnalyticsDto> {
    const event = await this.findById(eventId);

    const registrations = await this.registrationModel.find({
      event: event._id,
      checkedInAt: { $exists: true },
    }).limit(10000);

    const totalCheckIns = registrations.length;

    // Group check-ins by time
    const timelineCounts = new Map<string, number>();
    const hourCounts = new Map<number, number>();

    for (const reg of registrations) {
      if (reg.checkedInAt) {
        const date = new Date(reg.checkedInAt);
        const timeKey = `${String(date.getHours()).padStart(2, '0')}:${String(Math.floor(date.getMinutes() / 15) * 15).padStart(2, '0')}`;
        timelineCounts.set(timeKey, (timelineCounts.get(timeKey) || 0) + 1);
        hourCounts.set(
          date.getHours(),
          (hourCounts.get(date.getHours()) || 0) + 1,
        );
      }
    }

    // Calculate peak hour
    let peakHour = 0;
    let peakCount = 0;
    hourCounts.forEach((count, hour) => {
      if (count > peakCount) {
        peakHour = hour;
        peakCount = count;
      }
    });

    // Calculate average check-in time
    const totalMinutes = registrations.reduce((sum, r) => {
      if (r.checkedInAt) {
        const date = new Date(r.checkedInAt);
        return sum + date.getHours() * 60 + date.getMinutes();
      }
      return sum;
    }, 0);
    const avgMinutes =
      totalCheckIns > 0 ? Math.round(totalMinutes / totalCheckIns) : 0;
    const avgHours = Math.floor(avgMinutes / 60);
    const avgMins = avgMinutes % 60;
    const averageCheckInTime = `${String(avgHours).padStart(2, '0')}:${String(avgMins).padStart(2, '0')}`;

    // Calculate early/on-time/late (relative to event start)
    const eventStart = new Date(event.startDate);
    if (event.startTime) {
      const [h, m] = event.startTime.split(':').map(Number);
      eventStart.setHours(h, m, 0, 0);
    }

    let earlyCheckIns = 0;
    let onTimeCheckIns = 0;
    let lateCheckIns = 0;

    for (const reg of registrations) {
      if (reg.checkedInAt) {
        const checkInTime = new Date(reg.checkedInAt);
        const diffMinutes =
          (checkInTime.getTime() - eventStart.getTime()) / (1000 * 60);

        if (diffMinutes < -30) {
          earlyCheckIns++;
        } else if (diffMinutes <= 15) {
          onTimeCheckIns++;
        } else {
          lateCheckIns++;
        }
      }
    }

    // Build timeline
    const checkInTimeline = Array.from(timelineCounts.entries())
      .map(([time, count]) => ({ time, count }))
      .sort((a, b) => a.time.localeCompare(b.time));

    return {
      totalCheckIns,
      checkInsByMethod: [
        { method: 'manual', count: totalCheckIns }, // Default - enhance with actual tracking
        { method: 'qr_code', count: 0 },
      ],
      averageCheckInTime,
      peakCheckInHour: peakHour,
      checkInTimeline,
      earlyCheckIns,
      onTimeCheckIns,
      lateCheckIns,
      checkedInByCommittee: [], // Can be enhanced with committee tracking
    };
  }

  async getCommitteeAnalytics(
    eventId: string,
  ): Promise<EventCommitteeAnalyticsDto> {
    const event = await this.findById(eventId);

    const committeeMembers = event.committee || [];
    const totalCommitteeMembers = committeeMembers.length;

    // Count roles distribution
    const rolesCount = new Map<string, number>();
    for (const member of committeeMembers) {
      rolesCount.set(member.role, (rolesCount.get(member.role) || 0) + 1);
    }

    const rolesDistribution = Array.from(rolesCount.entries()).map(
      ([role, count]) => ({
        role,
        count,
      }),
    );

    // Build member performance data
    const memberPerformance: CommitteeMemberPerformanceDto[] =
      committeeMembers.map((cm) => {
        const member = cm.member as any;
        return {
          memberId: cm.member.toString(),
          memberName:
            member?.firstName && member?.lastName
              ? `${member.firstName} ${member.lastName}`
              : 'Unknown',
          role: cm.role,
          assignedAt: cm.assignedAt,
          eventsAssigned: 1, // Current event
          tasksCompleted: 0, // Can be enhanced with task tracking
          tasksTotal: 0,
          checkInsPerformed: 0, // Can be enhanced with audit log analysis
          registrationsProcessed: 0,
          lastActivityDate: cm.assignedAt,
          performanceScore: 85, // Default score - can be calculated
        };
      });

    return {
      totalCommitteeMembers,
      rolesDistribution,
      totalCheckInsPerformed: 0, // Can be enhanced
      totalRegistrationsProcessed: 0, // Can be enhanced
      memberPerformance,
    };
  }

  async getMemberEngagementAnalytics(
    branchId: string,
    queryDto: EventAnalyticsQueryDto,
  ): Promise<MemberEngagementAnalyticsDto> {
    const filter: FilterQuery<EventDocument> = {
      branch: new Types.ObjectId(branchId),
    };

    if (queryDto.startDate || queryDto.endDate) {
      filter.startDate = {};
      if (queryDto.startDate)
        filter.startDate.$gte = new Date(queryDto.startDate);
      if (queryDto.endDate) filter.startDate.$lte = new Date(queryDto.endDate);
    }

    const events = await this.eventModel.find(filter).limit(1000);
    const eventIds = events.map((e) => e._id);

    // Get all attended registrations
    const attendedRegs = await this.registrationModel
      .find({
        event: { $in: eventIds },
        status: RegistrationStatus.ATTENDED,
        member: { $exists: true },
      })
      .populate('member', 'firstName lastName email')
      .limit(50000);

    // Calculate unique and repeat attendees
    const memberAttendance = new Map<
      string,
      { name: string; count: number; sessions: number }
    >();

    for (const reg of attendedRegs) {
      if (reg.member) {
        const memberId = reg.member.toString();
        const member = reg.member as any;
        const name =
          member?.firstName && member?.lastName
            ? `${member.firstName} ${member.lastName}`
            : 'Unknown';

        if (!memberAttendance.has(memberId)) {
          memberAttendance.set(memberId, { name, count: 0, sessions: 0 });
        }
        const current = memberAttendance.get(memberId)!;
        current.count++;
      }
    }

    const totalUniqueAttendees = memberAttendance.size;
    const repeatAttendees = Array.from(memberAttendance.values()).filter(
      (m) => m.count > 1,
    ).length;
    const firstTimeAttendees = totalUniqueAttendees - repeatAttendees;

    // Top attendees
    const topAttendees = Array.from(memberAttendance.entries())
      .map(([memberId, data]) => ({
        memberId,
        memberName: data.name,
        eventsAttended: data.count,
        totalSessions: 0,
        averageAttendanceRate: 100,
      }))
      .sort((a, b) => b.eventsAttended - a.eventsAttended)
      .slice(0, 10);

    // Attendees by event type
    const typeAttendance = new Map<
      string,
      { unique: Set<string>; total: number }
    >();
    for (const event of events) {
      const eventRegs = attendedRegs.filter(
        (r) => r.event.toString() === event._id.toString(),
      );

      if (!typeAttendance.has(event.type)) {
        typeAttendance.set(event.type, { unique: new Set(), total: 0 });
      }

      const current = typeAttendance.get(event.type)!;
      for (const reg of eventRegs) {
        if (reg.member) {
          current.unique.add(reg.member.toString());
          current.total++;
        }
      }
    }

    const attendeesByEventType = Array.from(typeAttendance.entries()).map(
      ([type, data]) => ({
        eventType: type,
        uniqueAttendees: data.unique.size,
        totalAttendances: data.total,
      }),
    );

    // Monthly engagement trend
    const monthlyTrend = new Map<
      string,
      { unique: Set<string>; total: number; new: Set<string> }
    >();
    const allTimeMembers = new Set<string>();

    for (const reg of attendedRegs.sort(
      (a, b) =>
        new Date(a.registeredAt).getTime() - new Date(b.registeredAt).getTime(),
    )) {
      if (reg.member) {
        const date = new Date(reg.registeredAt);
        const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
        const memberId = reg.member.toString();

        if (!monthlyTrend.has(monthKey)) {
          monthlyTrend.set(monthKey, {
            unique: new Set(),
            total: 0,
            new: new Set(),
          });
        }

        const current = monthlyTrend.get(monthKey)!;
        current.unique.add(memberId);
        current.total++;

        if (!allTimeMembers.has(memberId)) {
          current.new.add(memberId);
          allTimeMembers.add(memberId);
        }
      }
    }

    const engagementTrend = Array.from(monthlyTrend.entries())
      .map(([month, data]) => ({
        month,
        uniqueAttendees: data.unique.size,
        totalAttendances: data.total,
        newAttendees: data.new.size,
      }))
      .sort((a, b) => a.month.localeCompare(b.month));

    return {
      totalUniqueAttendees,
      repeatAttendees,
      firstTimeAttendees,
      repeatAttendeeRate:
        totalUniqueAttendees > 0
          ? Math.round((repeatAttendees / totalUniqueAttendees) * 100)
          : 0,
      topAttendees,
      attendeesByEventType,
      engagementTrend,
    };
  }

  async getDashboardAnalytics(
    branchId: string,
    queryDto: EventAnalyticsQueryDto,
  ): Promise<EventsDashboardAnalyticsDto> {
    // Get overview stats
    const overview = await this.getOverviewStats(branchId, queryDto);

    // Get attendance trends
    const attendanceTrends = await this.getAttendanceTrends(branchId, {
      ...queryDto,
      period: 'weekly',
    });

    // Get member engagement
    const memberEngagement = await this.getMemberEngagementAnalytics(
      branchId,
      queryDto,
    );

    // Get upcoming events
    const now = new Date();
    const upcomingEventsRaw = await this.eventModel
      .find({
        branch: new Types.ObjectId(branchId),
        startDate: { $gte: now },
        status: EventStatus.PUBLISHED,
      })
      .sort({ startDate: 1 })
      .limit(5);

    const upcomingEvents = upcomingEventsRaw.map((e) => ({
      eventId: e._id.toString(),
      title: e.title,
      startDate: e.startDate,
      registrationCount: e.registrationCount || 0,
      capacity: e.registrationSettings?.maxAttendees,
      capacityPercentage: e.registrationSettings?.maxAttendees
        ? Math.round(
            ((e.registrationCount || 0) / e.registrationSettings.maxAttendees) *
              100,
          )
        : undefined,
    }));

    // Get events by month
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

    const eventsForMonths = await this.eventModel.find({
      branch: new Types.ObjectId(branchId),
      startDate: { $gte: sixMonthsAgo },
    }).limit(1000);

    const monthlyEvents = new Map<
      string,
      { total: number; completed: number; cancelled: number }
    >();
    for (const event of eventsForMonths) {
      const monthKey = `${event.startDate.getFullYear()}-${String(event.startDate.getMonth() + 1).padStart(2, '0')}`;

      if (!monthlyEvents.has(monthKey)) {
        monthlyEvents.set(monthKey, { total: 0, completed: 0, cancelled: 0 });
      }

      const current = monthlyEvents.get(monthKey)!;
      current.total++;
      if (event.status === EventStatus.COMPLETED) current.completed++;
      if (event.status === EventStatus.CANCELLED) current.cancelled++;
    }

    const eventsByMonth = Array.from(monthlyEvents.entries())
      .map(([month, data]) => ({
        month,
        total: data.total,
        completed: data.completed,
        cancelled: data.cancelled,
      }))
      .sort((a, b) => a.month.localeCompare(b.month));

    return {
      overview,
      attendanceTrends,
      memberEngagement,
      upcomingEvents,
      recentActivity: [], // Can be enhanced with audit log integration
      eventsByMonth,
    };
  }

  // ========== PARTICIPANT ACCOUNTABILITY METHODS ==========

  async getParticipantAccountability(
    eventId: string,
    queryDto: ParticipantAccountabilityQueryDto,
  ): Promise<EventParticipantAccountabilitySummaryDto> {
    const event = await this.findById(eventId);

    const registrations = await this.registrationModel
      .find({
        event: event._id,
        status: { $nin: [RegistrationStatus.CANCELLED] },
      })
      .populate('member', 'firstName lastName email phone')
      .limit(10000);

    const sessions = await this.sessionModel.find({ event: event._id }).limit(500);
    const totalSessionsRequired = sessions.length;

    const participants: ParticipantAccountabilityDto[] = [];
    let totalAttendanceSum = 0;
    let totalAssessmentSum = 0;
    let assessmentCount = 0;

    // Counters for summary
    let excellentAttendance = 0;
    let goodAttendance = 0;
    let needsImprovement = 0;
    let atRisk = 0;
    let failed = 0;
    let passingParticipants = 0;
    let failingParticipants = 0;
    let incompleteAssessments = 0;
    let eligibleForCertification = 0;
    let certified = 0;
    let activeParticipants = 0;
    let inactiveParticipants = 0;
    let droppedParticipants = 0;

    const alerts: {
      type: string;
      severity: string;
      count: number;
      participants: { id: string; name: string }[];
    }[] = [];
    const missedSessionsParticipants: { id: string; name: string }[] = [];
    const failingAssessmentParticipants: { id: string; name: string }[] = [];
    const atRiskParticipants: { id: string; name: string }[] = [];
    const inactiveList: { id: string; name: string }[] = [];

    for (const registration of registrations) {
      const member = registration.member as any;
      const participantName =
        member?.firstName && member?.lastName
          ? `${member.firstName} ${member.lastName}`
          : `${registration.attendeeInfo.firstName} ${registration.attendeeInfo.lastName}`;
      const participantEmail =
        member?.email || registration.attendeeInfo.email || '';
      const participantPhone = member?.phone || registration.attendeeInfo.phone;

      // Get attendance records
      const attendanceRecords = await this.sessionAttendanceModel
        .find({
          registration: registration._id,
        })
        .populate('session', 'title date')
        .limit(500);

      const sessionsAttended = attendanceRecords.filter(
        (a) =>
          a.status === SessionAttendanceStatus.PRESENT ||
          a.status === SessionAttendanceStatus.LATE,
      ).length;
      const sessionsAbsent = attendanceRecords.filter(
        (a) => a.status === SessionAttendanceStatus.ABSENT,
      ).length;
      const sessionsExcused = attendanceRecords.filter(
        (a) => a.status === SessionAttendanceStatus.EXCUSED,
      ).length;
      const lateArrivals = attendanceRecords.filter(
        (a) => a.status === SessionAttendanceStatus.LATE,
      ).length;

      const attendancePercentage =
        totalSessionsRequired > 0
          ? Math.round((sessionsAttended / totalSessionsRequired) * 100)
          : 0;

      // Determine attendance status
      let attendanceStatus: string;
      if (attendancePercentage >= 90) {
        attendanceStatus = 'excellent';
        excellentAttendance++;
      } else if (attendancePercentage >= 75) {
        attendanceStatus = 'good';
        goodAttendance++;
      } else if (attendancePercentage >= 60) {
        attendanceStatus = 'needs_improvement';
        needsImprovement++;
      } else if (attendancePercentage >= 40) {
        attendanceStatus = 'at_risk';
        atRisk++;
        atRiskParticipants.push({
          id: registration._id.toString(),
          name: participantName,
        });
      } else {
        attendanceStatus = 'failed';
        failed++;
      }

      totalAttendanceSum += attendancePercentage;

      // Assessment data
      const assessmentResults = attendanceRecords.filter(
        (a) => a.assessmentResult?.score !== undefined,
      );
      const totalAssessments = sessions.filter(
        (s) => s.assessment?.hasAssessment,
      ).length;
      const assessmentsCompleted = assessmentResults.length;
      const assessmentsPassed = assessmentResults.filter(
        (a) => a.assessmentResult?.passed,
      ).length;
      const assessmentsFailed = assessmentResults.filter(
        (a) => !a.assessmentResult?.passed,
      ).length;

      const avgAssessmentScore =
        assessmentsCompleted > 0
          ? assessmentResults.reduce(
              (sum, a) => sum + (a.assessmentResult?.percentage || 0),
              0,
            ) / assessmentsCompleted
          : 0;

      if (assessmentsCompleted > 0) {
        totalAssessmentSum += avgAssessmentScore;
        assessmentCount++;
      }

      // Assessment status
      let assessmentStatus: string;
      if (assessmentsCompleted === 0 && totalAssessments > 0) {
        assessmentStatus = 'incomplete';
        incompleteAssessments++;
      } else if (assessmentsFailed > 0) {
        assessmentStatus = 'failing';
        failingParticipants++;
        failingAssessmentParticipants.push({
          id: registration._id.toString(),
          name: participantName,
        });
      } else {
        assessmentStatus = 'passing';
        passingParticipants++;
      }

      // Completion and certification
      const completionPercentage = Math.round(
        attendancePercentage * 0.6 + avgAssessmentScore * 0.4,
      );
      const isEligibleForCertification =
        attendancePercentage >=
          (event.trainingConfig?.minimumAttendancePercentage || 80) &&
        assessmentsFailed === 0;

      let certificationStatus: string;
      if (
        isEligibleForCertification &&
        event.trainingConfig?.hasCertification
      ) {
        certificationStatus = 'certified';
        certified++;
        eligibleForCertification++;
      } else if (completionPercentage >= 80) {
        certificationStatus = 'completed';
        eligibleForCertification++;
      } else if (sessionsAttended > 0) {
        certificationStatus = 'in_progress';
        activeParticipants++;
      } else {
        certificationStatus = 'not_started';
        if (registration.status === RegistrationStatus.NO_SHOW) {
          droppedParticipants++;
        } else {
          inactiveParticipants++;
          inactiveList.push({
            id: registration._id.toString(),
            name: participantName,
          });
        }
      }

      // Check for missed sessions
      if (sessionsAbsent > 0) {
        missedSessionsParticipants.push({
          id: registration._id.toString(),
          name: participantName,
        });
      }

      // Build session records
      const sessionRecords = attendanceRecords.map((a) => ({
        sessionId: a.session.toString(),
        sessionTitle: (a.session as any)?.title || '',
        sessionDate: a.checkInTime || new Date(),
        attendanceStatus: a.status,
        checkInTime: a.checkInTime,
        checkOutTime: a.checkOutTime,
        lateByMinutes: a.lateByMinutes,
        assessmentScore: a.assessmentResult?.score,
        assessmentPassed: a.assessmentResult?.passed,
        facilitatorNotes: a.facilitatorNotes,
      }));

      // Calculate follow-up flags
      const requiresFollowUp =
        attendanceStatus === 'at_risk' ||
        attendanceStatus === 'failed' ||
        assessmentStatus === 'failing';
      let followUpReason: string | undefined;
      if (requiresFollowUp) {
        const reasons: string[] = [];
        if (attendanceStatus === 'at_risk' || attendanceStatus === 'failed') {
          reasons.push('Low attendance');
        }
        if (assessmentStatus === 'failing') {
          reasons.push('Failed assessments');
        }
        followUpReason = reasons.join(', ');
      }

      // Last activity
      const lastAttendance = attendanceRecords.sort(
        (a, b) =>
          new Date(b.checkInTime || 0).getTime() -
          new Date(a.checkInTime || 0).getTime(),
      )[0];
      const lastActivityDate =
        lastAttendance?.checkInTime || registration.registeredAt;
      const daysInactive = Math.floor(
        (Date.now() - new Date(lastActivityDate).getTime()) /
          (1000 * 60 * 60 * 24),
      );

      // Apply query filters
      if (
        queryDto.attendanceStatus &&
        attendanceStatus !== queryDto.attendanceStatus
      )
        continue;
      if (
        queryDto.certificationStatus &&
        certificationStatus !== queryDto.certificationStatus
      )
        continue;
      if (queryDto.requiresFollowUp && !requiresFollowUp) continue;
      if (queryDto.search) {
        const searchLower = queryDto.search.toLowerCase();
        if (
          !participantName.toLowerCase().includes(searchLower) &&
          !participantEmail.toLowerCase().includes(searchLower)
        ) {
          continue;
        }
      }

      participants.push({
        registrationId: registration._id.toString(),
        participantId: registration.member?.toString(),
        participantName,
        participantEmail,
        participantPhone,
        participantType: registration.attendeeType,
        registrationDate: registration.registeredAt,
        registrationStatus: registration.status,
        totalSessionsRequired,
        sessionsAttended,
        sessionsAbsent,
        sessionsExcused,
        lateArrivals,
        attendancePercentage,
        attendanceStatus,
        totalAssessments,
        assessmentsCompleted,
        assessmentsPassed,
        assessmentsFailed,
        averageAssessmentScore: Math.round(avgAssessmentScore),
        assessmentStatus,
        completionPercentage,
        isEligibleForCertification,
        certificationStatus,
        sessionRecords,
        requiresFollowUp,
        followUpReason,
        lastActivityDate,
        daysInactive,
      });
    }

    // Build alerts
    if (missedSessionsParticipants.length > 0) {
      alerts.push({
        type: 'missed_sessions',
        severity: missedSessionsParticipants.length > 5 ? 'high' : 'medium',
        count: missedSessionsParticipants.length,
        participants: missedSessionsParticipants.slice(0, 5),
      });
    }
    if (failingAssessmentParticipants.length > 0) {
      alerts.push({
        type: 'failing_assessment',
        severity: 'high',
        count: failingAssessmentParticipants.length,
        participants: failingAssessmentParticipants.slice(0, 5),
      });
    }
    if (inactiveList.length > 0) {
      alerts.push({
        type: 'inactive',
        severity: 'medium',
        count: inactiveList.length,
        participants: inactiveList.slice(0, 5),
      });
    }
    if (atRiskParticipants.length > 0) {
      alerts.push({
        type: 'at_risk',
        severity: 'critical',
        count: atRiskParticipants.length,
        participants: atRiskParticipants.slice(0, 5),
      });
    }

    // Sort participants
    if (queryDto.sortBy) {
      const sortOrder = queryDto.sortOrder === 'desc' ? -1 : 1;
      participants.sort((a, b) => {
        switch (queryDto.sortBy) {
          case 'name':
            return (
              a.participantName.localeCompare(b.participantName) * sortOrder
            );
          case 'attendance':
            return (
              (a.attendancePercentage - b.attendancePercentage) * sortOrder
            );
          case 'progress':
            return (
              (a.completionPercentage - b.completionPercentage) * sortOrder
            );
          case 'score':
            return (
              (a.averageAssessmentScore - b.averageAssessmentScore) * sortOrder
            );
          case 'lastActivity':
            return (
              (new Date(a.lastActivityDate || 0).getTime() -
                new Date(b.lastActivityDate || 0).getTime()) *
              sortOrder
            );
          default:
            return 0;
        }
      });
    }

    // Pagination
    const page = queryDto.page || 1;
    const limit = queryDto.limit || 20;
    const paginatedParticipants = participants.slice(
      (page - 1) * limit,
      page * limit,
    );

    const totalParticipants = registrations.length;
    const averageAttendanceRate =
      totalParticipants > 0
        ? Math.round(totalAttendanceSum / totalParticipants)
        : 0;
    const averageAssessmentScore =
      assessmentCount > 0
        ? Math.round(totalAssessmentSum / assessmentCount)
        : 0;

    return {
      eventId: event._id.toString(),
      eventTitle: event.title,
      totalParticipants,
      activeParticipants,
      inactiveParticipants,
      droppedParticipants,
      averageAttendanceRate,
      excellentAttendance,
      goodAttendance,
      needsImprovement,
      atRisk,
      failed,
      averageAssessmentScore,
      passingParticipants,
      failingParticipants,
      incompleteAssessments,
      eligibleForCertification,
      certified,
      pendingCertification: eligibleForCertification - certified,
      certificationRate:
        totalParticipants > 0
          ? Math.round((certified / totalParticipants) * 100)
          : 0,
      alerts,
      participants: paginatedParticipants,
    };
  }

  async getTrainingAccountabilityReport(
    eventId: string,
    queryDto: ParticipantAccountabilityQueryDto,
  ): Promise<TrainingAccountabilityReportDto> {
    const event = await this.findById(eventId);
    const accountability = await this.getParticipantAccountability(
      eventId,
      queryDto,
    );

    const sessions = await this.sessionModel
      .find({ event: event._id })
      .sort({ order: 1 })
      .limit(500);

    // Build session breakdown
    const sessionBreakdown = await Promise.all(
      sessions.map(async (session) => {
        const attendances = await this.sessionAttendanceModel.find({
          session: session._id,
        }).limit(10000);
        const expectedAttendees = accountability.totalParticipants;
        const actualAttendees = attendances.filter(
          (a) =>
            a.status === SessionAttendanceStatus.PRESENT ||
            a.status === SessionAttendanceStatus.LATE,
        ).length;
        const lateArrivals = attendances.filter(
          (a) => a.status === SessionAttendanceStatus.LATE,
        ).length;
        const absences = attendances.filter(
          (a) => a.status === SessionAttendanceStatus.ABSENT,
        ).length;
        const excused = attendances.filter(
          (a) => a.status === SessionAttendanceStatus.EXCUSED,
        ).length;

        // Assessment data
        const assessmentResults = attendances.filter(
          (a) => a.assessmentResult?.score !== undefined,
        );
        const assessmentAverage =
          assessmentResults.length > 0
            ? assessmentResults.reduce(
                (sum, a) => sum + (a.assessmentResult?.percentage || 0),
                0,
              ) / assessmentResults.length
            : undefined;
        const assessmentPassRate =
          assessmentResults.length > 0
            ? Math.round(
                (assessmentResults.filter((a) => a.assessmentResult?.passed)
                  .length /
                  assessmentResults.length) *
                  100,
              )
            : undefined;

        return {
          sessionId: session._id.toString(),
          sessionTitle: session.title,
          sessionDate: session.date,
          expectedAttendees,
          actualAttendees,
          attendanceRate:
            expectedAttendees > 0
              ? Math.round((actualAttendees / expectedAttendees) * 100)
              : 0,
          lateArrivals,
          absences,
          excused,
          assessmentAverage: assessmentAverage
            ? Math.round(assessmentAverage)
            : undefined,
          assessmentPassRate,
        };
      }),
    );

    // Participant status breakdown
    const statusGroups = {
      excellent: accountability.participants.filter(
        (p) => p.attendanceStatus === 'excellent',
      ),
      good: accountability.participants.filter(
        (p) => p.attendanceStatus === 'good',
      ),
      needs_improvement: accountability.participants.filter(
        (p) => p.attendanceStatus === 'needs_improvement',
      ),
      at_risk: accountability.participants.filter(
        (p) => p.attendanceStatus === 'at_risk',
      ),
      failed: accountability.participants.filter(
        (p) => p.attendanceStatus === 'failed',
      ),
    };

    const participantStatusBreakdown = Object.entries(statusGroups).map(
      ([status, participants]) => ({
        status,
        count: participants.length,
        percentage:
          accountability.totalParticipants > 0
            ? Math.round(
                (participants.length / accountability.totalParticipants) * 100,
              )
            : 0,
        participants: participants.slice(0, 5).map((p) => ({
          id: p.registrationId,
          name: p.participantName,
          email: p.participantEmail,
          progress: p.completionPercentage,
        })),
      }),
    );

    // At-risk participants with detailed info
    const atRiskParticipants = accountability.participants
      .filter(
        (p) =>
          p.attendanceStatus === 'at_risk' ||
          p.attendanceStatus === 'failed' ||
          p.assessmentStatus === 'failing',
      )
      .map((p) => {
        const riskFactors: string[] = [];
        let riskLevel: 'medium' | 'high' | 'critical' = 'medium';

        if (p.attendancePercentage < 40) {
          riskFactors.push('Very low attendance');
          riskLevel = 'critical';
        } else if (p.attendancePercentage < 60) {
          riskFactors.push('Low attendance');
          riskLevel = 'high';
        }

        if (p.assessmentsFailed > 0) {
          riskFactors.push(`${p.assessmentsFailed} failed assessment(s)`);
          if (riskLevel !== 'critical') riskLevel = 'high';
        }

        if (p.daysInactive && p.daysInactive > 14) {
          riskFactors.push(`Inactive for ${p.daysInactive} days`);
        }

        let recommendedAction = 'Monitor progress';
        if (riskLevel === 'critical') {
          recommendedAction = 'Immediate intervention required';
        } else if (riskLevel === 'high') {
          recommendedAction = 'Schedule one-on-one meeting';
        }

        return {
          registrationId: p.registrationId,
          participantName: p.participantName,
          participantEmail: p.participantEmail,
          riskLevel,
          riskFactors,
          currentProgress: p.completionPercentage,
          missedSessions: p.sessionsAbsent,
          failedAssessments: p.assessmentsFailed,
          recommendedAction,
        };
      })
      .sort((a, b) => {
        const levelOrder = { critical: 0, high: 1, medium: 2 };
        return levelOrder[a.riskLevel] - levelOrder[b.riskLevel];
      });

    // Top performers
    const topPerformers = accountability.participants
      .filter(
        (p) =>
          p.attendanceStatus === 'excellent' || p.attendanceStatus === 'good',
      )
      .sort((a, b) => {
        const scoreA =
          a.attendancePercentage * 0.5 + a.averageAssessmentScore * 0.5;
        const scoreB =
          b.attendancePercentage * 0.5 + b.averageAssessmentScore * 0.5;
        return scoreB - scoreA;
      })
      .slice(0, 10)
      .map((p) => ({
        registrationId: p.registrationId,
        participantName: p.participantName,
        attendanceRate: p.attendancePercentage,
        assessmentAverage: p.averageAssessmentScore,
        overallScore: Math.round(
          p.attendancePercentage * 0.5 + p.averageAssessmentScore * 0.5,
        ),
      }));

    return {
      eventId: event._id.toString(),
      eventTitle: event.title,
      reportGeneratedAt: new Date(),
      totalEnrolled: accountability.totalParticipants,
      totalActive: accountability.activeParticipants,
      totalCompleted:
        accountability.certified + accountability.excellentAttendance,
      totalDropped: accountability.droppedParticipants,
      completionRate: accountability.certificationRate,
      averageProgress: Math.round(
        accountability.participants.reduce(
          (sum, p) => sum + p.completionPercentage,
          0,
        ) / (accountability.participants.length || 1),
      ),
      sessionBreakdown,
      participantStatusBreakdown,
      atRiskParticipants,
      topPerformers,
    };
  }

  // ========== PARTNERSHIP MANAGEMENT ==========

  /**
   * Submit partnership inquiry from public form
   */
  async submitPartnership(
    eventSlug: string,
    submitPartnerDto: SubmitPartnerDto,
  ): Promise<EventPartnerDocument> {
    // Find event by registrationSlug
    const event = await this.eventModel.findOne(publicEventFilter(eventSlug));
    if (!event) {
      throw new NotFoundException('Event not found');
    }

    // Check if event accepts partnerships
    if (
      event.status === EventStatus.CANCELLED ||
      event.status === EventStatus.COMPLETED
    ) {
      throw new BadRequestException(
        `Event is ${event.status.toLowerCase()}. Partnership inquiries are not accepted.`,
      );
    }

    // Check for duplicate email for this event
    const existing = await this.partnerModel.findOne({
      event: event._id,
      email: submitPartnerDto.email.toLowerCase(),
    });

    if (existing) {
      throw new ConflictException(
        'A partnership inquiry with this email already exists for this event',
      );
    }

    // Create partner record
    const partner = new this.partnerModel({
      event: event._id,
      branch: event.branch,
      name: submitPartnerDto.name,
      company: submitPartnerDto.company,
      email: submitPartnerDto.email.toLowerCase(),
      phone: submitPartnerDto.phone,
      interestDetails: submitPartnerDto.interestDetails,
      status: PartnerStatus.PENDING,
    });

    await partner.save();

    // Queue partner emails (fire-and-forget)
    Promise.all([
      this.emailQueue.add('partner-inquiry-confirmation', {
        partnerId: partner._id.toString(),
        partnerEmail: partner.email,
        partnerName: partner.name,
        eventTitle: event.title,
      }),
      this.emailQueue.add('partner-inquiry-notification', {
        partnerId: partner._id.toString(),
        partnerName: partner.name,
        partnerEmail: partner.email,
        partnerCompany: partner.company,
        partnerPhone: partner.phone,
        eventTitle: event.title,
        interestDetails: partner.interestDetails,
        adminEmail: event.contactEmail || 'lbs@powerpointtribe.org',
      }),
    ]).catch((err) => {
      this.logger.error(
        `Failed to queue partner emails for ${partner.email}: ${err.message}`,
      );
    });

    this.logger.log(
      `Partnership inquiry submitted for event ${event.title} by ${partner.email}`,
    );

    return partner;
  }

  /**
   * Get partners with filtering and pagination
   */
  async getPartners(
    eventId: string,
    queryDto: QueryPartnersDto,
  ): Promise<PaginatedResult<EventPartnerDocument>> {
    // Verify event exists and user has access
    const event = await this.findById(eventId);

    // Build filter query
    const filter: FilterQuery<EventPartnerDocument> = {
      event: new Types.ObjectId(eventId),
    };

    // Apply filters
    if (queryDto.status) {
      filter.status = queryDto.status;
    }

    if (queryDto.assignedTo) {
      filter.assignedTo = new Types.ObjectId(queryDto.assignedTo);
    }

    if (queryDto.search) {
      const searchRegex = new RegExp(queryDto.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [
        { name: searchRegex },
        { email: searchRegex },
        { company: searchRegex },
      ];
    }

    if (queryDto.startDate || queryDto.endDate) {
      filter.submittedAt = {};
      if (queryDto.startDate) {
        filter.submittedAt.$gte = new Date(queryDto.startDate);
      }
      if (queryDto.endDate) {
        filter.submittedAt.$lte = new Date(queryDto.endDate);
      }
    }

    // Pagination
    const page = queryDto.page || 1;
    const limit = queryDto.limit || 20;
    const skip = (page - 1) * limit;

    // Execute query
    const [partners, total] = await Promise.all([
      this.partnerModel
        .find(filter)
        .sort({ submittedAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('assignedTo', 'firstName lastName email')
        .exec(),
      this.partnerModel.countDocuments(filter),
    ]);

    return createPaginatedResult(partners, total, page, limit);
  }

  /**
   * Update partner status
   */
  async updatePartnerStatus(
    eventId: string,
    partnerId: string,
    updateDto: UpdatePartnerStatusDto,
  ): Promise<EventPartnerDocument> {
    // Verify event exists and user has access
    await this.findById(eventId);

    // Find partner
    const partner = await this.partnerModel.findOne({
      _id: partnerId,
      event: new Types.ObjectId(eventId),
    });

    if (!partner) {
      throw new NotFoundException('Partner not found');
    }

    // Update status
    partner.status = updateDto.status;

    // Update notes if provided
    if (updateDto.notes !== undefined) {
      partner.notes = updateDto.notes;
    }

    // Update assigned member if provided
    if (updateDto.assignedTo) {
      partner.assignedTo = new Types.ObjectId(updateDto.assignedTo);
    }

    // Update status-specific timestamps
    if (updateDto.status === PartnerStatus.CONTACTED && !partner.contactedAt) {
      partner.contactedAt = new Date();
    } else if (updateDto.status === PartnerStatus.CONFIRMED) {
      partner.confirmedAt = new Date();
    } else if (updateDto.status === PartnerStatus.DECLINED) {
      partner.declinedAt = new Date();
    }

    await partner.save();

    this.logger.log(
      `Partner ${partnerId} status updated to ${updateDto.status} for event ${eventId}`,
    );

    return partner;
  }

  async updatePartnerDetails(
    eventId: string,
    partnerId: string,
    dto: UpdatePartnerDetailsDto,
  ): Promise<EventPartnerDocument> {
    const partner = await this.partnerModel.findOne({
      _id: partnerId,
      event: new Types.ObjectId(eventId),
    });

    if (!partner) {
      throw new NotFoundException('Partner not found');
    }

    if (dto.name !== undefined) partner.name = dto.name;
    if (dto.company !== undefined) partner.company = dto.company;
    if (dto.email !== undefined) partner.email = dto.email;
    if (dto.phone !== undefined) partner.phone = dto.phone;
    if (dto.interestDetails !== undefined)
      partner.interestDetails = dto.interestDetails;
    if (dto.notes !== undefined) partner.notes = dto.notes;

    return partner.save();
  }

  async deletePartner(
    eventId: string,
    partnerId: string,
  ): Promise<{ deleted: boolean }> {
    const result = await this.partnerModel.findOneAndDelete({
      _id: partnerId,
      event: new Types.ObjectId(eventId),
    });

    if (!result) {
      throw new NotFoundException('Partner not found');
    }

    return { deleted: true };
  }

  /**
   * Contact a partner via email
   */
  async contactPartner(
    eventId: string,
    partnerId: string,
    contactDto: ContactPartnerDto,
  ): Promise<void> {
    // Verify event exists and user has access
    const event = await this.findById(eventId);

    // Find partner
    const partner = await this.partnerModel.findOne({
      _id: partnerId,
      event: new Types.ObjectId(eventId),
    });

    if (!partner) {
      throw new NotFoundException('Partner not found');
    }

    // Send email via email provider
    await this.emailProvider.sendEmail({
      to: partner.email,
      subject: contactDto.subject,
      html: contactDto.message,
      from: process.env.SENDGRID_FROM_EMAIL || 'noreply@powerpointtribe.org',
    });

    // Update partner status if requested
    if (contactDto.updateStatus) {
      partner.status = contactDto.updateStatus;
      if (
        contactDto.updateStatus === PartnerStatus.CONTACTED &&
        !partner.contactedAt
      ) {
        partner.contactedAt = new Date();
      }
      await partner.save();
    } else if (partner.status === PartnerStatus.PENDING) {
      // Auto-update to contacted if still pending
      partner.status = PartnerStatus.CONTACTED;
      partner.contactedAt = new Date();
      await partner.save();
    }

    this.logger.log(
      `Email sent to partner ${partner.email} for event ${event.title}`,
    );
  }

  /**
   * Send bulk email to partners
   */
  async sendBulkEmailToPartners(
    eventId: string,
    bulkEmailDto: BulkPartnerEmailDto,
  ): Promise<{ jobId: string; recipientCount: number }> {
    // Verify event exists and user has access
    const event = await this.findById(eventId);

    // Build filter for partners
    const filter: FilterQuery<EventPartnerDocument> = {
      event: new Types.ObjectId(eventId),
    };

    // If specific partner IDs provided, use those
    if (bulkEmailDto.partnerIds && bulkEmailDto.partnerIds.length > 0) {
      filter._id = {
        $in: bulkEmailDto.partnerIds.map((id) => new Types.ObjectId(id)),
      };
    }
    // Otherwise filter by status
    else if (bulkEmailDto.statuses && bulkEmailDto.statuses.length > 0) {
      filter.status = { $in: bulkEmailDto.statuses };
    }

    // Get all matching partners
    const partners = await this.partnerModel
      .find(filter)
      .select('_id email name company')
      .limit(10000);

    if (partners.length === 0) {
      throw new BadRequestException('No partners match the specified criteria');
    }

    // Queue bulk email job
    const job = await this.emailQueue.add(
      'bulk-partner-email',
      {
        eventId: event._id.toString(),
        eventTitle: event.title,
        subject: bulkEmailDto.subject,
        message: bulkEmailDto.message,
        partners: partners.map((p) => ({
          id: p._id.toString(),
          email: p.email,
          name: p.name,
          company: p.company,
        })),
        scheduledFor: bulkEmailDto.scheduledFor,
        senderEmail: event.registrationSettings?.senderEmail,
        senderName: event.registrationSettings?.senderName,
      },
      {
        delay: bulkEmailDto.scheduledFor
          ? new Date(bulkEmailDto.scheduledFor).getTime() - Date.now()
          : 0,
      },
    );

    this.logger.log(
      `Bulk email queued for ${partners.length} partners for event ${event.title}`,
    );

    return {
      jobId: job.id.toString(),
      recipientCount: partners.length,
    };
  }

  /**
   * Send bulk email to registrants
   */
  async sendBulkEmailToRegistrants(
    eventId: string,
    bulkEmailDto: {
      subject: string;
      message: string;
      statuses?: RegistrationStatus[];
      registrationIds?: string[];
      scheduledFor?: string;
    },
    // In-app-only (facilitator announcements): persist the notification for the
    // learner portal bell/Updates, but DO NOT send an email.
    inAppOnly = false,
  ): Promise<{ jobId: string | null; recipientCount: number }> {
    // Verify event exists and user has access
    const event = await this.findById(eventId);

    // Build filter for registrations
    const filter: FilterQuery<EventRegistrationDocument> = {
      event: new Types.ObjectId(eventId),
    };

    // If specific registration IDs provided, use those
    if (
      bulkEmailDto.registrationIds &&
      bulkEmailDto.registrationIds.length > 0
    ) {
      filter._id = {
        $in: bulkEmailDto.registrationIds.map((id) => new Types.ObjectId(id)),
      };
    }
    // Otherwise filter by status
    else if (bulkEmailDto.statuses && bulkEmailDto.statuses.length > 0) {
      filter.status = { $in: bulkEmailDto.statuses };
    }

    // Get all matching registrations
    const registrations = await this.registrationModel
      .find(filter)
      .select('_id attendeeInfo customFieldResponses checkInCode')
      .limit(10000);

    if (registrations.length === 0) {
      throw new BadRequestException(
        'No registrations match the specified criteria',
      );
    }

    // Queue the bulk email — skipped entirely for in-app-only announcements.
    let job: any = null;
    if (!inAppOnly)
      job = await this.emailQueue.add(
      'bulk-registration-email',
      {
        eventId: event._id.toString(),
        eventTitle: event.title,
        subject: bulkEmailDto.subject,
        message: bulkEmailDto.message,
        registrations: registrations.map((r) => ({
          id: r._id.toString(),
          email: r.attendeeInfo.email,
          firstName: r.attendeeInfo.firstName,
          lastName: r.attendeeInfo.lastName,
          checkInCode: r.checkInCode,
          customFieldResponses: r.customFieldResponses,
        })),
        senderEmail: event.registrationSettings?.senderEmail,
        senderName: event.registrationSettings?.senderName,
        scheduledFor: bulkEmailDto.scheduledFor,
      },
      {
        delay: bulkEmailDto.scheduledFor
          ? new Date(bulkEmailDto.scheduledFor).getTime() - Date.now()
          : 0,
      },
    );

    if (job)
      this.logger.log(
        `Bulk email queued for ${registrations.length} registrations for event ${event.title}`,
      );

    // Also persist it as an in-app notification for the learner portal (bell +
    // Updates tab). Non-fatal if it fails — the email is the primary channel.
    try {
      await this.announcementModel.create({
        event: event._id,
        subject: bulkEmailDto.subject,
        message: bulkEmailDto.message,
        audience:
          bulkEmailDto.registrationIds &&
          bulkEmailDto.registrationIds.length > 0
            ? 'accepted'
            : 'all',
        senderName: event.registrationSettings?.senderName,
      });
    } catch (e) {
      this.logger.warn(
        `Failed to persist announcement notification: ${(e as Error).message}`,
      );
    }

    return {
      jobId: job ? job.id.toString() : null,
      recipientCount: registrations.length,
    };
  }

  /** List an event's announcements (facilitator history), newest first. */
  async listAnnouncements(eventId: string) {
    const event = await this.findById(eventId);
    const items = await this.announcementModel
      .find({ event: event._id })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return {
      items: items.map((a) => ({
        id: String(a._id),
        subject: a.subject,
        message: a.message,
        audience: a.audience,
        senderName: a.senderName,
        createdAt: (a as any).createdAt,
        updatedAt: (a as any).updatedAt,
      })),
    };
  }

  /** Edit an announcement's subject/message (updates the learners' Updates). */
  async updateAnnouncement(
    eventId: string,
    announcementId: string,
    dto: { subject?: string; message?: string },
  ) {
    const event = await this.findById(eventId);
    const update: Record<string, string> = {};
    if (dto.subject !== undefined) update.subject = dto.subject;
    if (dto.message !== undefined) update.message = dto.message;
    const updated = await this.announcementModel.findOneAndUpdate(
      { _id: announcementId, event: event._id },
      { $set: update },
      { new: true },
    );
    if (!updated) throw new NotFoundException('Announcement not found');
    return { success: true };
  }

  /** Delete an announcement (also removes it from learners' Updates). */
  async deleteAnnouncement(eventId: string, announcementId: string) {
    const event = await this.findById(eventId);
    const res = await this.announcementModel.deleteOne({
      _id: announcementId,
      event: event._id,
    });
    if (!res.deletedCount) throw new NotFoundException('Announcement not found');
    return { success: true };
  }

  /**
   * Export registrations in specified format (CSV, Excel, PDF)
   */
  async exportRegistrations(
    eventId: string,
    filters?: any,
    format: 'csv' | 'xlsx' | 'pdf' = 'xlsx',
  ): Promise<any> {
    const { ExportUtil } = await import('./utils/export.util');

    // Verify event exists
    const event = await this.findById(eventId);

    // Build query with filters
    const query: any = { event: new Types.ObjectId(eventId) };

    if (filters?.status) {
      query.status = filters.status;
    }

    if (filters?.search) {
      query.$or = [
        { 'attendeeInfo.firstName': { $regex: filters.search, $options: 'i' } },
        { 'attendeeInfo.lastName': { $regex: filters.search, $options: 'i' } },
        { 'attendeeInfo.email': { $regex: filters.search, $options: 'i' } },
        { 'attendeeInfo.phone': { $regex: filters.search, $options: 'i' } },
      ];
    }

    // Get filtered registrations
    const registrations = await this.registrationModel
      .find(query)
      .populate('member', 'firstName lastName email phone')
      .sort({ registeredAt: -1 })
      .limit(10000)
      .exec();

    // Get custom field definitions from event
    const customFields = event.registrationSettings?.customFields || [];

    // Define columns
    const columns = [
      { header: 'Registration ID', key: 'registrationId', width: 25 },
      { header: 'First Name', key: 'firstName', width: 15 },
      { header: 'Last Name', key: 'lastName', width: 15 },
      { header: 'Email', key: 'email', width: 25 },
      { header: 'Phone', key: 'phone', width: 15 },
      { header: 'Gender', key: 'gender', width: 10 },
      { header: 'Attendee Type', key: 'attendeeType', width: 15 },
      { header: 'Status', key: 'status', width: 12 },
      { header: 'Check-in Code', key: 'checkInCode', width: 15 },
      { header: 'Registered At', key: 'registeredAt', width: 18 },
      { header: 'Confirmed At', key: 'confirmedAt', width: 18 },
      { header: 'Checked In At', key: 'checkedInAt', width: 18 },
    ];

    // Add custom field columns
    customFields.forEach((field) => {
      columns.push({
        header: field.label,
        key: field.id,
        width: 20,
      });
    });

    columns.push({ header: 'Notes', key: 'notes', width: 30 });

    // Transform data
    const data = registrations.map((reg) => {
      const baseData: any = {
        registrationId: reg._id.toString(),
        firstName: reg.attendeeInfo.firstName,
        lastName: reg.attendeeInfo.lastName,
        email: reg.attendeeInfo.email || '',
        phone: reg.attendeeInfo.phone || '',
        gender: reg.attendeeInfo.gender || '',
        attendeeType: reg.attendeeType,
        status: reg.status,
        checkInCode: reg.checkInCode || '',
        registeredAt: reg.registeredAt,
        confirmedAt: reg.confirmedAt || '',
        checkedInAt: reg.checkedInAt || '',
        notes: reg.notes || '',
      };

      // Add custom field responses
      if (reg.customFieldResponses) {
        reg.customFieldResponses.forEach((value, key) => {
          baseData[key] = value;
        });
      }

      return baseData;
    });

    // Generate export based on format
    if (format === 'csv') {
      return ExportUtil.generateCSV(data, columns);
    } else if (format === 'xlsx') {
      return ExportUtil.generateExcel(
        data,
        columns,
        `${event.title} - Registrations`,
      );
    } else if (format === 'pdf') {
      return ExportUtil.generatePDF(
        data,
        columns,
        `${event.title} - Registrations`,
      );
    }
  }

  /**
   * Get partner analytics
   */
  async getPartnerAnalytics(eventId: string): Promise<any> {
    // Verify event exists and user has access
    const event = await this.findById(eventId);

    // Get all partners for the event
    const partners = await this.partnerModel.find({
      event: new Types.ObjectId(eventId),
    }).limit(10000);

    // Calculate statistics
    const total = partners.length;
    const statusBreakdown = {
      pending: partners.filter((p) => p.status === PartnerStatus.PENDING)
        .length,
      contacted: partners.filter((p) => p.status === PartnerStatus.CONTACTED)
        .length,
      inDiscussion: partners.filter(
        (p) => p.status === PartnerStatus.IN_DISCUSSION,
      ).length,
      confirmed: partners.filter((p) => p.status === PartnerStatus.CONFIRMED)
        .length,
      declined: partners.filter((p) => p.status === PartnerStatus.DECLINED)
        .length,
    };

    const conversionRate =
      total > 0 ? Math.round((statusBreakdown.confirmed / total) * 100) : 0;

    // Timeline data (last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const recentInquiries = partners.filter(
      (p) => p.submittedAt >= thirtyDaysAgo,
    );

    return {
      eventId: event._id.toString(),
      eventTitle: event.title,
      totalInquiries: total,
      statusBreakdown,
      conversionRate,
      recentInquiries: recentInquiries.length,
      avgResponseTime: null, // Can be calculated if needed
      topCompanies: this.getTopCompanies(partners),
    };
  }

  /**
   * Helper: Get top companies from partners
   */
  private getTopCompanies(
    partners: EventPartnerDocument[],
  ): Array<{ company: string; count: number }> {
    const companyMap = new Map<string, number>();

    partners.forEach((p) => {
      if (p.company) {
        const count = companyMap.get(p.company) || 0;
        companyMap.set(p.company, count + 1);
      }
    });

    return Array.from(companyMap.entries())
      .map(([company, count]) => ({ company, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);
  }

  /**
   * Export partners in specified format (CSV, Excel, PDF)
   */
  async exportPartners(
    eventId: string,
    filters?: any,
    format: 'csv' | 'xlsx' | 'pdf' = 'xlsx',
  ): Promise<any> {
    const { ExportUtil } = await import('./utils/export.util');

    // Verify event exists
    const event = await this.findById(eventId);

    // Build query with filters
    const query: any = { event: new Types.ObjectId(eventId) };

    if (filters?.status) {
      query.status = filters.status;
    }

    if (filters?.search) {
      query.$or = [
        { name: { $regex: filters.search, $options: 'i' } },
        { company: { $regex: filters.search, $options: 'i' } },
        { email: { $regex: filters.search, $options: 'i' } },
      ];
    }

    // Get filtered partners
    const partners = await this.partnerModel
      .find(query)
      .populate('assignedTo', 'firstName lastName email')
      .sort({ submittedAt: -1 })
      .limit(10000)
      .exec();

    // Define columns
    const columns = [
      { header: 'Partner ID', key: 'partnerId', width: 25 },
      { header: 'Name', key: 'name', width: 20 },
      { header: 'Company', key: 'company', width: 25 },
      { header: 'Email', key: 'email', width: 25 },
      { header: 'Phone', key: 'phone', width: 15 },
      { header: 'Interest Details', key: 'interestDetails', width: 40 },
      { header: 'Status', key: 'status', width: 15 },
      { header: 'Submitted At', key: 'submittedAt', width: 18 },
      { header: 'Contacted At', key: 'contactedAt', width: 18 },
      { header: 'Confirmed At', key: 'confirmedAt', width: 18 },
      { header: 'Declined At', key: 'declinedAt', width: 18 },
      { header: 'Assigned To', key: 'assignedTo', width: 20 },
      { header: 'Notes', key: 'notes', width: 30 },
    ];

    // Transform data
    const data = partners.map((partner) => {
      const assignedMember = partner.assignedTo as any;
      const assignedToName =
        assignedMember &&
        typeof assignedMember === 'object' &&
        assignedMember.firstName
          ? `${assignedMember.firstName} ${assignedMember.lastName}`
          : '';

      return {
        partnerId: partner._id.toString(),
        name: partner.name,
        company: partner.company || '',
        email: partner.email,
        phone: partner.phone,
        interestDetails: partner.interestDetails,
        status: partner.status,
        submittedAt: partner.submittedAt,
        contactedAt: partner.contactedAt || '',
        confirmedAt: partner.confirmedAt || '',
        declinedAt: partner.declinedAt || '',
        assignedTo: assignedToName,
        notes: partner.notes || '',
      };
    });

    // Generate export based on format
    if (format === 'csv') {
      return ExportUtil.generateCSV(data, columns);
    } else if (format === 'xlsx') {
      return ExportUtil.generateExcel(
        data,
        columns,
        `${event.title} - Partners`,
      );
    } else if (format === 'pdf') {
      return ExportUtil.generatePDF(data, columns, `${event.title} - Partners`);
    }
  }

  /**
   * Find upcoming events for reminders (used by scheduler)
   */
  async findUpcomingEvents(daysArray: number[]): Promise<EventDocument[]> {
    const events: EventDocument[] = [];

    for (const days of daysArray) {
      const targetDate = new Date();
      targetDate.setDate(targetDate.getDate() + days);
      targetDate.setHours(0, 0, 0, 0);

      const nextDay = new Date(targetDate);
      nextDay.setDate(nextDay.getDate() + 1);

      const upcomingEvents = await this.eventModel.find({
        startDate: {
          $gte: targetDate,
          $lt: nextDay,
        },
        status: EventStatus.PUBLISHED,
      }).limit(100);

      events.push(...upcomingEvents);
    }

    return events;
  }

  /**
   * Get confirmed registrations for event (used by reminder scheduler)
   */
  async getConfirmedRegistrations(
    eventId: Types.ObjectId,
  ): Promise<EventRegistrationDocument[]> {
    return this.registrationModel.find({
      event: eventId,
      status: RegistrationStatus.CONFIRMED,
    }).limit(10000);
  }

  // ========== ACCOUNTABILITY TRACKING ==========

  /**
   * Record or update weekly accountability metrics for a participant
   */
  async recordAccountability(
    eventId: string,
    dto: RecordAccountabilityDto,
    submittedBy?: string,
  ): Promise<AccountabilityEntryDocument> {
    const event = await this.findById(eventId);
    if (!event) throw new NotFoundException('Event not found');

    const registration = await this.registrationModel.findById(
      dto.registrationId,
    );
    if (!registration) throw new NotFoundException('Registration not found');

    const data: any = {
      event: new Types.ObjectId(eventId),
      registration: new Types.ObjectId(dto.registrationId),
      week: dto.week,
      platform: dto.platform,
      postCount: dto.postCount,
      postLinks: dto.postLinks || [],
      engagementRate: dto.engagementRate,
      followerGrowth: dto.followerGrowth,
      consistencyScore: dto.consistencyScore,
      peerReviewScore: dto.peerReviewScore || 0,
      notes: dto.notes,
    };

    if (dto.weekStartDate) data.weekStartDate = new Date(dto.weekStartDate);
    if (submittedBy) data.submittedBy = new Types.ObjectId(submittedBy);

    const entry = await this.accountabilityModel.findOneAndUpdate(
      {
        event: new Types.ObjectId(eventId),
        registration: new Types.ObjectId(dto.registrationId),
        week: dto.week,
      },
      { $set: data },
      { upsert: true, new: true },
    );

    return entry;
  }

  /**
   * Get all accountability entries for one participant
   */
  async getAccountabilityForRegistration(
    eventId: string,
    registrationId: string,
  ): Promise<AccountabilityEntryDocument[]> {
    return this.accountabilityModel
      .find({
        event: new Types.ObjectId(eventId),
        registration: new Types.ObjectId(registrationId),
      })
      .sort({ week: 1 })
      .limit(500)
      .exec();
  }

  /**
   * Get accountability overview for all participants (optionally filtered by week)
   */
  async getAccountabilityOverview(
    eventId: string,
    query?: AccountabilityQueryDto,
  ): Promise<{
    entries: any[];
    summary: any;
  }> {
    const filter: any = { event: new Types.ObjectId(eventId) };
    if (query?.week) filter.week = query.week;

    const entries = await this.accountabilityModel
      .find(filter)
      .populate({
        path: 'registration',
        select: 'attendeeInfo customFieldResponses checkInCode',
      })
      .sort({ week: 1, 'registration.attendeeInfo.firstName': 1 })
      .limit(10000)
      .exec();

    // Calculate summary
    const weekEntries = query?.week
      ? entries
      : entries.filter(
          (e) => e.week === Math.max(...entries.map((x) => x.week)),
        );

    const totalParticipants = weekEntries.length;
    const avgPostCount =
      totalParticipants > 0
        ? weekEntries.reduce((sum, e) => sum + e.postCount, 0) /
          totalParticipants
        : 0;
    const avgEngagement =
      totalParticipants > 0
        ? weekEntries.reduce((sum, e) => sum + e.engagementRate, 0) /
          totalParticipants
        : 0;
    const avgConsistency =
      totalParticipants > 0
        ? weekEntries.reduce((sum, e) => sum + e.consistencyScore, 0) /
          totalParticipants
        : 0;
    const totalFollowerGrowth = weekEntries.reduce(
      (sum, e) => sum + e.followerGrowth,
      0,
    );

    return {
      entries,
      summary: {
        totalParticipants,
        avgPostCount: Math.round(avgPostCount * 10) / 10,
        avgEngagement: Math.round(avgEngagement * 10) / 10,
        avgConsistency: Math.round(avgConsistency * 10) / 10,
        totalFollowerGrowth,
        weeksTracked: [...new Set(entries.map((e) => e.week))].length,
      },
    };
  }

  // ========== TESTIMONY OPERATIONS ==========

  async enableTestimonyForm(eventId: string): Promise<EventDocument> {
    const event = await this.eventModel.findById(eventId);
    if (!event) {
      throw new NotFoundException('Event not found');
    }
    event.testimonyFormEnabled = true;
    await event.save();
    return event;
  }

  async disableTestimonyForm(eventId: string): Promise<EventDocument> {
    const event = await this.eventModel.findById(eventId);
    if (!event) {
      throw new NotFoundException('Event not found');
    }
    event.testimonyFormEnabled = false;
    await event.save();
    return event;
  }

  async submitTestimony(
    slug: string,
    data: { fullName: string; email?: string; phone?: string; testimony: string; title?: string; isAnonymous?: boolean },
  ): Promise<TestimonyDocument> {
    const event = await this.eventModel.findOne(publicEventFilter(slug));
    if (!event) {
      throw new NotFoundException('Event not found');
    }
    if (!event.testimonyFormEnabled) {
      throw new BadRequestException('Testimony form is not enabled for this event');
    }
    const testimony = await this.testimonyModel.create({
      event: event._id,
      fullName: data.isAnonymous ? 'Anonymous' : data.fullName,
      email: data.email,
      phone: data.phone,
      testimony: data.testimony,
      title: data.title,
      isAnonymous: data.isAnonymous || false,
    });
    await this.eventModel.updateOne(
      { _id: event._id },
      { $inc: { testimonyCount: 1 } },
    );
    return testimony;
  }

  async getTestimonies(
    eventId: string,
    query: { page?: number; limit?: number; search?: string },
  ): Promise<{ data: TestimonyDocument[]; total: number; page: number; limit: number }> {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;
    const filter: FilterQuery<TestimonyDocument> = { event: new Types.ObjectId(eventId) };
    if (query.search) {
      filter.$or = [
        { fullName: { $regex: query.search, $options: 'i' } },
        { testimony: { $regex: query.search, $options: 'i' } },
        { title: { $regex: query.search, $options: 'i' } },
      ];
    }
    const [data, total] = await Promise.all([
      this.testimonyModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.testimonyModel.countDocuments(filter),
    ]);
    return { data, total, page, limit };
  }

  async toggleTestimonyFeatured(testimonyId: string): Promise<TestimonyDocument> {
    const testimony = await this.testimonyModel.findById(testimonyId);
    if (!testimony) {
      throw new NotFoundException('Testimony not found');
    }
    testimony.isFeatured = !testimony.isFeatured;
    await testimony.save();
    return testimony;
  }

  async deleteTestimony(testimonyId: string): Promise<void> {
    const testimony = await this.testimonyModel.findById(testimonyId);
    if (!testimony) {
      throw new NotFoundException('Testimony not found');
    }
    await this.eventModel.updateOne(
      { _id: testimony.event },
      { $inc: { testimonyCount: -1 } },
    );
    await this.testimonyModel.deleteOne({ _id: testimonyId });
  }

  async getTestimonyFormInfo(slug: string): Promise<{
    event: { title: string; bannerImage?: string; description?: string };
    enabled: boolean;
    formConfig?: any;
  }> {
    const event = await this.eventModel
      .findOne(publicEventFilter(slug))
      .select('title bannerImage description testimonyFormEnabled testimonyFormId')
      .populate('testimonyFormId')
      .exec();
    if (!event) {
      throw new NotFoundException('Event not found');
    }

    const formConfig = event.testimonyFormId
      ? (event.testimonyFormId as any)
      : null;

    return {
      event: {
        title: event.title,
        bannerImage: event.bannerImage,
        description: event.description,
      },
      enabled: event.testimonyFormEnabled,
      formConfig: formConfig?.isActive ? formConfig : null,
    };
  }

  async linkTestimonyForm(eventId: string, formId: string): Promise<EventDocument> {
    const event = await this.eventModel.findById(eventId);
    if (!event) throw new NotFoundException('Event not found');
    event.testimonyFormId = new Types.ObjectId(formId);
    await event.save();
    return event;
  }

  async unlinkTestimonyForm(eventId: string): Promise<EventDocument> {
    const event = await this.eventModel.findById(eventId);
    if (!event) throw new NotFoundException('Event not found');
    event.testimonyFormId = undefined;
    await event.save();
    return event;
  }

  // ==================== Feedback ====================

  async enableFeedbackForm(eventId: string): Promise<EventDocument> {
    const event = await this.eventModel.findById(eventId);
    if (!event) throw new NotFoundException('Event not found');
    event.feedbackFormEnabled = true;
    await event.save();
    return event;
  }

  async disableFeedbackForm(eventId: string): Promise<EventDocument> {
    const event = await this.eventModel.findById(eventId);
    if (!event) throw new NotFoundException('Event not found');
    event.feedbackFormEnabled = false;
    await event.save();
    return event;
  }

  async submitFeedback(
    slug: string,
    data: {
      fullName: string;
      email?: string;
      rating?: number;
      message: string;
      isAnonymous?: boolean;
    },
  ): Promise<FeedbackDocument> {
    const event = await this.eventModel.findOne(publicEventFilter(slug));
    if (!event) throw new NotFoundException('Event not found');
    if (!event.feedbackFormEnabled) {
      throw new BadRequestException('Feedback form is not enabled for this event');
    }
    const feedback = await this.feedbackModel.create({
      event: event._id,
      fullName: data.isAnonymous ? 'Anonymous' : data.fullName,
      email: data.email,
      rating: data.rating,
      message: data.message,
      isAnonymous: data.isAnonymous || false,
    });
    await this.eventModel.updateOne(
      { _id: event._id },
      { $inc: { feedbackCount: 1 } },
    );
    return feedback;
  }

  async getFeedbacks(
    eventId: string,
    query: { page?: number; limit?: number; search?: string },
  ): Promise<{ data: FeedbackDocument[]; total: number; page: number; limit: number }> {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;
    const filter: FilterQuery<FeedbackDocument> = { event: new Types.ObjectId(eventId) };
    if (query.search) {
      filter.$or = [
        { fullName: { $regex: query.search, $options: 'i' } },
        { message: { $regex: query.search, $options: 'i' } },
      ];
    }
    const [data, total] = await Promise.all([
      this.feedbackModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.feedbackModel.countDocuments(filter),
    ]);
    return { data, total, page, limit };
  }

  async deleteFeedback(feedbackId: string): Promise<void> {
    const feedback = await this.feedbackModel.findById(feedbackId);
    if (!feedback) throw new NotFoundException('Feedback not found');
    await this.eventModel.updateOne(
      { _id: feedback.event },
      { $inc: { feedbackCount: -1 } },
    );
    await this.feedbackModel.deleteOne({ _id: feedbackId });
  }

  async getFeedbackFormInfo(slug: string): Promise<{
    event: { title: string; bannerImage?: string; description?: string };
    enabled: boolean;
    formConfig?: any;
  }> {
    const event = await this.eventModel
      .findOne(publicEventFilter(slug))
      .select('title bannerImage description feedbackFormEnabled feedbackFormId')
      .populate('feedbackFormId')
      .exec();
    if (!event) throw new NotFoundException('Event not found');

    const formConfig = event.feedbackFormId
      ? (event.feedbackFormId as any)
      : null;

    return {
      event: {
        title: event.title,
        bannerImage: event.bannerImage,
        description: event.description,
      },
      enabled: event.feedbackFormEnabled,
      formConfig: formConfig?.isActive ? formConfig : null,
    };
  }

  async linkFeedbackForm(eventId: string, formId: string): Promise<EventDocument> {
    const event = await this.eventModel.findById(eventId);
    if (!event) throw new NotFoundException('Event not found');
    event.feedbackFormId = new Types.ObjectId(formId);
    await event.save();
    return event;
  }

  async unlinkFeedbackForm(eventId: string): Promise<EventDocument> {
    const event = await this.eventModel.findById(eventId);
    if (!event) throw new NotFoundException('Event not found');
    event.feedbackFormId = undefined;
    await event.save();
    return event;
  }
}

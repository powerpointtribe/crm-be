import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Inject,
  forwardRef,
  Logger,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, FilterQuery, Types } from 'mongoose';
import { Member, MemberDocument } from './schemas/member.schema';
import { CreateMemberDto } from './dto/create-member.dto';
import { UpdateMemberDto } from './dto/update-member.dto';
import { MemberSearchDto } from './dto/member-search.dto';
import {
  BulkMemberOperationDto,
  BulkMemberResultDto,
} from './dto/bulk-member.dto';
import {
  BulkImportMasterDto,
  MasterImportMemberDto,
  BulkImportMasterResultDto,
} from './dto/bulk-import-master.dto';
import { GroupType } from '../common/enums/group-types.enum';
import { Group, GroupDocument } from '../groups/schemas/group.schema';
import { Branch, BranchDocument } from '../branches/schemas/branch.schema';
import {
  PaginatedResult,
  createPaginatedResult,
} from '../common/utils/pagination.util';
import { QueryBuilder, escapeRegex } from '../common/utils/query-builder.util';
import { BulkOperationUtil } from '../common/utils/bulk-operation.util';
import { BulkOperationType } from '../common/interfaces/bulk-operation.interface';
import { MemberCSVMappingUtil } from './utils/member-csv-mapping.util';
import { MembershipStatus } from '../common/enums/member-status.enum';
import { AccountType } from '../common/enums/account-type.enum';
import {
  BranchAccessService,
  BranchFilterContext,
} from '../common/services/branch-access.service';
import { RolesService } from '../roles/services/roles.service';
import { MemberLifecycleService } from '../activity-tracker/member-lifecycle.service';
import { generateDefaultPassword } from '../common/utils/password-generator';
import {
  ProfileSubmission,
  ProfileSubmissionDocument,
  SubmissionStatus,
} from './schemas/profile-submission.schema';

function maskEmail(email?: string): string | undefined {
  if (!email) return undefined;
  const [user, domain] = email.split('@');
  if (!domain) return undefined;
  return `${user.slice(0, 1)}${'*'.repeat(Math.max(3, user.length - 1))}@${domain}`;
}

function maskPhone(phone?: string): string | undefined {
  if (!phone) return undefined;
  const digits = phone.replace(/\s+/g, '');
  return digits.length > 4 ? `${'*'.repeat(digits.length - 4)}${digits.slice(-4)}` : '****';
}

@Injectable()
export class MembersService {
  private readonly logger = new Logger(MembersService.name);

  constructor(
    @InjectModel(Member.name) private memberModel: Model<MemberDocument>,
    @InjectModel(ProfileSubmission.name) private submissionModel: Model<ProfileSubmissionDocument>,
    @InjectModel(Group.name) private groupModel: Model<GroupDocument>,
    @InjectModel(Branch.name) private branchModel: Model<BranchDocument>,
    private branchAccessService: BranchAccessService,
    @Inject(forwardRef(() => RolesService))
    private rolesService: RolesService,
    private memberLifecycleService: MemberLifecycleService,
  ) {}

  async create(createMemberDto: CreateMemberDto, initiatedByUserId?: string): Promise<MemberDocument> {
    // Auto-generate password if not provided
    if (!createMemberDto.password) {
      createMemberDto.password = generateDefaultPassword();
    }

    // Hash the password
    const bcrypt = await import('bcryptjs');
    createMemberDto.password = await bcrypt.hash(createMemberDto.password, 10);

    // Check for exact duplicate (all four fields must match)
    await this.checkForExactDuplicate(
      createMemberDto.firstName,
      createMemberDto.lastName,
      createMemberDto.email,
      createMemberDto.phone || '',
    );

    // Validate and convert dateOfBirth
    let dateOfBirth: Date | undefined;
    if (createMemberDto.dateOfBirth) {
      dateOfBirth = new Date(createMemberDto.dateOfBirth);
      if (isNaN(dateOfBirth.getTime())) {
        throw new BadRequestException(
          'Invalid date format for dateOfBirth. Use YYYY-MM-DD format.',
        );
      }
    }

    // Validate district exists and is of type 'district'
    if (createMemberDto.district) {
      const district = await this.groupModel.findById(createMemberDto.district);
      if (!district) {
        throw new BadRequestException(
          `District with ID ${createMemberDto.district} not found`,
        );
      }
      if (district.type !== GroupType.DISTRICT) {
        throw new BadRequestException(
          `Group with ID ${createMemberDto.district} is not a district (type: ${district.type})`,
        );
      }
    }

    // Validate unit (if provided) exists and is of type 'unit'
    if (createMemberDto.unit) {
      const unit = await this.groupModel.findById(createMemberDto.unit);
      if (!unit) {
        throw new BadRequestException(
          `Unit with ID ${createMemberDto.unit} not found`,
        );
      }
      if (unit.type !== GroupType.UNIT) {
        throw new BadRequestException(
          `Group with ID ${createMemberDto.unit} is not a unit (type: ${unit.type})`,
        );
      }
    }

    // Determine membership status: if assigned to a unit, upgrade to DC unless already LXL or higher
    let membershipStatus = createMemberDto.membershipStatus;
    if (createMemberDto.unit) {
      const leadershipStatuses = [
        MembershipStatus.LXL,
        MembershipStatus.DIRECTOR,
        MembershipStatus.PASTOR,
        MembershipStatus.CAMPUS_PASTOR,
        MembershipStatus.SENIOR_PASTOR,
      ];
      if (!leadershipStatuses.includes(membershipStatus as MembershipStatus)) {
        membershipStatus = MembershipStatus.DC;
      }
    }

    const member = new this.memberModel({
      ...createMemberDto,
      email: createMemberDto.email.toLowerCase(),
      dateOfBirth,
      membershipStatus,
      isActive: true,
      dateJoined: createMemberDto.dateJoined
        ? new Date(createMemberDto.dateJoined)
        : new Date(),
      address: createMemberDto.address
        ? {
            ...createMemberDto.address,
            state: createMemberDto.address.state || 'Lagos',
            country: createMemberDto.address.country || 'Nigeria',
          }
        : {
            street: '',
            city: '',
            state: 'Lagos',
            country: 'Nigeria',
          },
    });

    const savedMember = await member.save();

    // Log lifecycle events asynchronously (don't block the response)
    // Use the provided user ID or fall back to the member's own ID
    const effectiveInitiatorId = initiatedByUserId || savedMember._id.toString();
    this.logMemberCreationEvents(savedMember, createMemberDto, effectiveInitiatorId).catch((err) => {
      this.logger.error('Error logging member creation events:', err);
    });

    return savedMember;
  }

  /**
   * Log all lifecycle events for member creation
   */
  private async logMemberCreationEvents(
    member: MemberDocument,
    createMemberDto: CreateMemberDto,
    initiatedBy: string,
  ): Promise<void> {
    const memberId = member._id.toString();

    try {
      // 1. Log member registration with the dateJoined
      await this.memberLifecycleService.logMemberRegistration(
        memberId,
        initiatedBy,
        'member-creation',
        member.dateJoined,
      );
      this.logger.log(`Activity logged: Member registration for ${memberId}, dateJoined: ${member.dateJoined}`);
    } catch (error) {
      this.logger.error(`Failed to log member registration for ${memberId}:`, error);
    }

    // 2. Log district assignment if provided
    if (createMemberDto.district) {
      try {
        const district = await this.groupModel.findById(createMemberDto.district);
        if (district) {
          await this.memberLifecycleService.logDistrictAssignment(
            memberId,
            createMemberDto.district.toString(),
            district.name,
            initiatedBy,
          );
          this.logger.log(`Activity logged: District assignment for ${memberId}`);
        }
      } catch (error) {
        this.logger.error(`Failed to log district assignment for ${memberId}:`, error);
      }
    }

    // 3. Log unit assignment if provided (first-time = DC enrollment)
    if (createMemberDto.unit) {
      try {
        const unit = await this.groupModel.findById(createMemberDto.unit);
        if (unit) {
          await this.memberLifecycleService.logUnitAssignment(
            memberId,
            createMemberDto.unit.toString(),
            unit.name,
            initiatedBy,
            undefined, // no previous unit
            undefined, // no previous unit name
            true, // is first unit assignment (DC enrollment)
          );
          this.logger.log(`Activity logged: Unit assignment (DC enrollment) for ${memberId}`);
        }
      } catch (error) {
        this.logger.error(`Failed to log unit assignment for ${memberId}:`, error);
      }
    }
  }

  // Duplicate checking methods

  /**
   * Check for exact duplicate - only rejects if ALL four fields match
   */
  async checkForExactDuplicate(
    firstName: string,
    lastName: string,
    email: string,
    phone: string,
  ): Promise<void> {
    const existingMember = await this.findExactDuplicate(
      firstName,
      lastName,
      email,
      phone,
    );

    if (existingMember) {
      throw new BadRequestException({
        message: 'A member with the same name, email, and phone already exists',
        duplicate: {
          id: existingMember._id,
          name: `${existingMember.firstName} ${existingMember.lastName}`,
          email: existingMember.email,
          phone: existingMember.phone,
          membershipStatus: existingMember.membershipStatus,
          dateJoined: existingMember.dateJoined,
        },
        suggestion: 'Please review the existing record or update it instead',
      });
    }
  }

  /**
   * Find exact duplicate by firstName, lastName, email, AND phone (all must match)
   */
  async findExactDuplicate(
    firstName: string,
    lastName: string,
    email: string,
    phone: string,
  ): Promise<MemberDocument | null> {
    return this.memberModel
      .findOne({
        firstName: { $regex: new RegExp(`^${escapeRegex(firstName)}$`, 'i') },
        lastName: { $regex: new RegExp(`^${escapeRegex(lastName)}$`, 'i') },
        email: email?.toLowerCase(),
        phone: phone,
        isActive: true,
      })
      .select('firstName lastName email phone membershipStatus dateJoined')
      .exec();
  }

  /**
   * @deprecated Use checkForExactDuplicate instead
   */
  async checkForDuplicates(email: string, phone: string): Promise<void> {
    const existingMembers = await this.findDuplicates(email, phone);

    if (existingMembers.length > 0) {
      const duplicateInfo = existingMembers.map((member) => {
        const duplicateFields: string[] = [];
        if (member.email === email.toLowerCase()) duplicateFields.push('email');
        if (member.phone === phone) duplicateFields.push('phone');

        return {
          id: member._id,
          name: `${member.firstName} ${member.lastName}`,
          duplicateFields,
          membershipStatus: member.membershipStatus,
          dateJoined: member.dateJoined,
        };
      });

      throw new BadRequestException({
        message: 'Duplicate data found',
        duplicates: duplicateInfo,
        suggestion:
          'Please review existing records or update them instead of creating new ones',
      });
    }
  }

  async findDuplicates(
    email?: string,
    phone?: string,
  ): Promise<MemberDocument[]> {
    const query = { isActive: true };
    const orConditions: any[] = [];

    if (email) {
      orConditions.push({ email: email.toLowerCase() });
    }

    if (phone) {
      orConditions.push({ phone: phone });
    }

    if (orConditions.length > 0) {
      (query as any).$or = orConditions;
    } else {
      return [];
    }

    return this.memberModel
      .find(query)
      .select('firstName lastName email phone membershipStatus dateJoined')
      .limit(100)
      .exec();
  }

  async findPotentialDuplicates(): Promise<{
    emailDuplicates: any[];
    phoneDuplicates: any[];
    nameDuplicates: any[];
  }> {
    // Find email duplicates
    const emailDuplicates = await this.memberModel.aggregate([
      { $match: { isActive: true, email: { $exists: true, $ne: '' } } },
      {
        $group: {
          _id: '$email',
          count: { $sum: 1 },
          members: { $push: '$$ROOT' },
        },
      },
      { $match: { count: { $gt: 1 } } },
      {
        $project: {
          email: '$_id',
          count: 1,
          members: {
            firstName: 1,
            lastName: 1,
            email: 1,
            phone: 1,
            membershipStatus: 1,
            dateJoined: 1,
          },
        },
      },
    ]);

    // Find phone duplicates
    const phoneDuplicates = await this.memberModel.aggregate([
      { $match: { isActive: true, phone: { $exists: true, $ne: '' } } },
      {
        $group: {
          _id: '$phone',
          count: { $sum: 1 },
          members: { $push: '$$ROOT' },
        },
      },
      { $match: { count: { $gt: 1 } } },
      {
        $project: {
          phone: '$_id',
          count: 1,
          members: {
            firstName: 1,
            lastName: 1,
            email: 1,
            phone: 1,
            membershipStatus: 1,
            dateJoined: 1,
          },
        },
      },
    ]);

    // Find potential name duplicates (same first and last name)
    const nameDuplicates = await this.memberModel.aggregate([
      { $match: { isActive: true } },
      {
        $group: {
          _id: {
            firstName: { $toLower: '$firstName' },
            lastName: { $toLower: '$lastName' },
          },
          count: { $sum: 1 },
          members: { $push: '$$ROOT' },
        },
      },
      { $match: { count: { $gt: 1 } } },
      {
        $project: {
          name: { $concat: ['$_id.firstName', ' ', '$_id.lastName'] },
          count: 1,
          members: {
            firstName: 1,
            lastName: 1,
            email: 1,
            phone: 1,
            membershipStatus: 1,
            dateJoined: 1,
            dateOfBirth: 1,
          },
        },
      },
    ]);

    return {
      emailDuplicates,
      phoneDuplicates,
      nameDuplicates,
    };
  }

  async mergeMemberRecords(
    primaryMemberId: string,
    duplicateMemberIds: string[],
  ): Promise<MemberDocument> {
    const primaryMember = await this.findById(primaryMemberId);
    if (!primaryMember) {
      throw new NotFoundException('Primary member not found');
    }

    const duplicateMembers = await this.memberModel.find({
      _id: { $in: duplicateMemberIds },
      isActive: true,
    }).limit(50);

    if (duplicateMembers.length !== duplicateMemberIds.length) {
      throw new BadRequestException('Some duplicate members not found');
    }

    // Merge data from duplicate records to primary record
    const mergeData: any = {};

    // Collect all unique ministries, skills, and additional groups
    const allMinistries = new Set(primaryMember.ministries || []);
    const allSkills = new Set(primaryMember.skills || []);
    const allAdditionalGroups = new Set(
      primaryMember.additionalGroups?.map((id) => id.toString()) || [],
    );

    duplicateMembers.forEach((duplicate) => {
      duplicate.ministries?.forEach((ministry) => allMinistries.add(ministry));
      duplicate.skills?.forEach((skill) => allSkills.add(skill));
      duplicate.additionalGroups?.forEach((group) =>
        allAdditionalGroups.add(group.toString()),
      );
    });

    mergeData.ministries = Array.from(allMinistries);
    mergeData.skills = Array.from(allSkills);
    mergeData.additionalGroups = Array.from(allAdditionalGroups).map(
      (id) => new Types.ObjectId(id),
    );

    // Update primary member with merged data
    await this.memberModel.findByIdAndUpdate(
      primaryMemberId,
      { $set: mergeData },
      { new: true },
    );

    // Deactivate duplicate members with merge notes
    await this.memberModel.updateMany(
      { _id: { $in: duplicateMemberIds } },
      {
        $set: {
          isActive: false,
          notes: `Merged with member ${primaryMemberId} on ${new Date().toISOString()}`,
        },
      },
    );

    const mergedMember = await this.findById(primaryMemberId);
    if (!mergedMember) {
      throw new NotFoundException('Primary member not found after merge operation');
    }
    return mergedMember;
  }

  /**
   * Build a leadership scope filter for the requesting user.
   * If the user leads groups, only members in those groups are visible.
   * If the user has no leadership but has district/unit, show those members.
   * Otherwise, only show self.
   */
  async buildLeadershipScopeFilter(
    userId: Types.ObjectId,
    userDistrict?: Types.ObjectId,
    userUnit?: Types.ObjectId,
  ): Promise<FilterQuery<MemberDocument>> {
    // Find groups where this user is a leader
    // Compare against both ObjectId and String because bulk import may store as either
    const userIdStr = userId.toString();
    const leadGroups = await this.groupModel
      .find({
        $or: [
          { districtPastor: { $in: [userId, userIdStr] } },
          { unitHead: { $in: [userId, userIdStr] } },
          { assistantUnitHead: { $in: [userId, userIdStr] } },
          { ministryDirector: { $in: [userId, userIdStr] } },
        ],
        isActive: true,
      })
      .select('_id type')
      .limit(100)
      .lean();

    if (leadGroups.length > 0) {
      const districtIds = leadGroups
        .filter((g) => g.type === GroupType.DISTRICT)
        .map((g) => g._id);
      const unitIds = leadGroups
        .filter((g) => g.type === GroupType.UNIT)
        .map((g) => g._id);
      const ministryIds = leadGroups
        .filter(
          (g) => g.type === GroupType.MINISTRY || g.type === GroupType.COMMITTEE,
        )
        .map((g) => g._id);

      const conditions: FilterQuery<MemberDocument>[] = [
        { _id: userId }, // Always include self
      ];
      if (districtIds.length > 0) {
        conditions.push({ district: { $in: districtIds } });
      }
      if (unitIds.length > 0) {
        conditions.push({ unit: { $in: unitIds } });
      }
      if (ministryIds.length > 0) {
        const ministryGroups = await this.groupModel
          .find({ _id: { $in: ministryIds } })
          .select('members')
          .lean();
        const ministryMemberIds = ministryGroups.flatMap((g) =>
          (g.members || []).map((id) =>
            id instanceof Types.ObjectId ? id : new Types.ObjectId(String(id)),
          ),
        );
        if (ministryMemberIds.length > 0) {
          conditions.push({ _id: { $in: ministryMemberIds } });
        }
      }
      return { $or: conditions };
    }

    // Not a leader of any group - only show self
    return { _id: userId };
  }

  async findAll(
    searchDto: MemberSearchDto,
    branchFilterContext?: BranchFilterContext,
    leadershipScopeFilter?: FilterQuery<MemberDocument>,
  ): Promise<PaginatedResult<MemberDocument>> {
    const {
      page = 1,
      limit = 10,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc',
      membershipStatus,
      leadershipRole,
      gender,
      maritalStatus,
      districtId,
      unitId,
      ministry,
      dateJoinedFrom,
      dateJoinedTo,
      minAge,
      maxAge,
      branchId,
      hasDistrict,
      birthdayMonth,
      hasPermission,
    } = searchDto;

    const skip = (page - 1) * limit;
    let filterQuery: FilterQuery<MemberDocument> = {
      isActive: true,
      accountType: { $ne: AccountType.OPERATIONAL },
    };

    // Apply branch filtering based on user permissions
    if (branchFilterContext) {
      // Override branchId from query if user has view-all permission and specified one
      const effectiveContext: BranchFilterContext = {
        ...branchFilterContext,
        selectedBranchId: branchId || branchFilterContext.selectedBranchId,
      };
      filterQuery = this.branchAccessService.applyBranchFilter(
        filterQuery,
        effectiveContext,
        'branch',
      );
    }

    // Apply leadership scope filtering (leaders see only their group members)
    if (leadershipScopeFilter) {
      // Merge with existing $and or create one
      if (filterQuery.$and) {
        (filterQuery.$and as any[]).push(leadershipScopeFilter);
      } else {
        filterQuery = { $and: [filterQuery, leadershipScopeFilter] };
      }
    }

    // Text search
    if (search) {
      const searchQuery = QueryBuilder.buildSearchQuery(search, [
        'firstName',
        'lastName',
        'email',
        'phone',
        'occupation',
      ]);
      Object.assign(filterQuery, searchQuery);
    }

    // Status filters
    if (membershipStatus) filterQuery.membershipStatus = membershipStatus;
    if (gender) filterQuery.gender = gender;
    if (maritalStatus) filterQuery.maritalStatus = maritalStatus;

    // Leadership role filter - find members who hold leadership positions in groups
    if (leadershipRole) {
      const roleFieldMap: Record<string, string> = {
        unit_head: 'unitHead',
        district_pastor: 'districtPastor',
        ministry_director: 'ministryDirector',
      };
      const roleFields = leadershipRole === 'unit_head'
        ? ['unitHead', 'assistantUnitHead']
        : [roleFieldMap[leadershipRole]];

      if (roleFields.length > 0 && roleFields[0]) {
        const orConditions = roleFields.map((field) => ({
          [field]: { $exists: true, $ne: null },
        }));
        const leaderGroups = await this.groupModel
          .find({ isActive: true, $or: orConditions })
          .select(roleFields.join(' '))
          .limit(500)
          .exec();

        const memberIds = new Set<string>();
        for (const group of leaderGroups) {
          for (const field of roleFields) {
            const val = (group as any)[field];
            if (val) memberIds.add(val.toString());
          }
        }

        filterQuery._id = { $in: Array.from(memberIds).map((id) => new Types.ObjectId(id)) };
      }
    }

    // Church structure filters
    if (districtId) filterQuery.district = districtId;
    if (unitId) filterQuery.unit = unitId;

    // Ministry filter
    if (ministry) filterQuery.ministries = { $in: [ministry] };

    // Date range filter
    if (dateJoinedFrom || dateJoinedTo) {
      const dateQuery = QueryBuilder.buildDateRangeQuery(
        dateJoinedFrom,
        dateJoinedTo,
        'dateJoined',
      );
      Object.assign(filterQuery, dateQuery);
    }

    // Has district filter (members assigned to any district)
    if (hasDistrict === true) {
      filterQuery.district = { $exists: true, $ne: null };
    } else if (hasDistrict === false) {
      filterQuery.district = { $in: [null, undefined] };
    }

    // Birthday month filter
    if (birthdayMonth !== undefined) {
      filterQuery.$expr = {
        $eq: [{ $month: '$dateOfBirth' }, birthdayMonth],
      };
    }

    // Age range filter
    if (minAge !== undefined || maxAge !== undefined) {
      const today = new Date();
      const ageQuery: any = {};

      if (maxAge !== undefined) {
        const minBirthDate = new Date(
          today.getFullYear() - maxAge - 1,
          today.getMonth(),
          today.getDate(),
        );
        ageQuery.$gte = minBirthDate;
      }

      if (minAge !== undefined) {
        const maxBirthDate = new Date(
          today.getFullYear() - minAge,
          today.getMonth(),
          today.getDate(),
        );
        ageQuery.$lte = maxBirthDate;
      }

      filterQuery.dateOfBirth = ageQuery;
    }

    if (hasPermission) {
      const roleIds = await this.rolesService.findRoleIdsByPermission(hasPermission);
      if (roleIds.length > 0) {
        filterQuery.role = { $in: roleIds };
      } else {
        return createPaginatedResult([], 0, page, limit);
      }
    }

    // Build sort query
    const sortQuery = QueryBuilder.buildSortQuery(sortBy, sortOrder);

    // Execute queries with proper population
    // Optimized query with lean() and reduced populates for list view
    // Only populate essential fields needed for list display
    const [members, total] = await Promise.all([
      this.memberModel
        .find(filterQuery)
        .select('_id firstName lastName email phone membershipStatus dateJoined dateOfBirth branch district unit isActive')
        .populate({
          path: 'branch',
          select: '_id name',
          options: { strictPopulate: false }
        })
        .populate({
          path: 'district',
          select: '_id name type',
          options: { strictPopulate: false }
        })
        .populate({
          path: 'unit',
          select: '_id name type',
          options: { strictPopulate: false }
        })
        .lean() // Return plain JS objects for better performance
        .sort(sortQuery)
        .skip(skip)
        .limit(limit)
        .exec(),
      this.memberModel.countDocuments(filterQuery),
    ]);

    // Clean members with invalid district/unit references
    // Since we're using lean(), members are already plain objects
    const cleanedMembers = members.map(member => {
      // If district is not a valid populated object, set it to undefined
      if (member.district && typeof member.district === 'string') {
        delete member.district;
      }

      // If unit is not a valid populated object, set it to undefined
      if (member.unit && typeof member.unit === 'string') {
        delete member.unit;
      }

      return member;
    });

    return createPaginatedResult(cleanedMembers as any, total, page, limit);
  }

  async findById(id: string): Promise<MemberDocument | null> {
    return this.memberModel
      .findById(id)
      .populate('role')
      .populate('additionalRoles')
      .populate('branch', '_id name')
      .populate('district', '_id name type description meetingSchedule branch')
      .populate('unit', '_id name type description branch')
      .populate('spouse', 'firstName lastName email phone')
      .populate('children', 'firstName lastName email phone dateOfBirth')
      .populate('parent', 'firstName lastName email phone')
      .populate('additionalGroups', 'name type description')
      .exec();
  }

  async findForAuth(id: string): Promise<any | null> {
    return this.memberModel
      .findById(id)
      .select('_id email firstName lastName isActive role additionalRoles membershipStatus district unit branch additionalGroups preferences systemRoles phone')
      .populate('role', '_id slug name displayName level permissions isActive')
      .populate('additionalRoles', '_id slug name permissions isActive')
      .populate('branch', '_id name')
      .populate('district', '_id name type')
      .populate('unit', '_id name type')
      .populate('additionalGroups', '_id name type')
      .lean()
      .exec();
  }

  async findByUserId(userId: string): Promise<MemberDocument | null> {
    // Since users are now represented by members, userId is the memberId
    return this.memberModel.findById(userId).exec();
  }

  async updatePreferences(
    memberId: string,
    preferences: Partial<{
      theme: 'light' | 'dark' | 'system';
      language: string;
      notifications: {
        email?: boolean;
        sms?: boolean;
        push?: boolean;
        followUpReminders?: boolean;
        weeklyReports?: boolean;
      };
      display: {
        compactMode?: boolean;
        showWelcomeMessage?: boolean;
      };
    }>,
  ): Promise<MemberDocument | null> {
    const member = await this.memberModel.findById(memberId);
    if (!member) {
      throw new NotFoundException('Member not found');
    }

    // Merge preferences with existing
    const updatedPreferences = {
      theme: preferences.theme || member.preferences?.theme || 'system',
      language: preferences.language || member.preferences?.language || 'en',
      notifications: {
        email: preferences.notifications?.email ?? member.preferences?.notifications?.email ?? true,
        sms: preferences.notifications?.sms ?? member.preferences?.notifications?.sms ?? false,
        push: preferences.notifications?.push ?? member.preferences?.notifications?.push ?? true,
        followUpReminders: preferences.notifications?.followUpReminders ?? member.preferences?.notifications?.followUpReminders ?? true,
        weeklyReports: preferences.notifications?.weeklyReports ?? member.preferences?.notifications?.weeklyReports ?? false,
      },
      display: {
        compactMode: preferences.display?.compactMode ?? member.preferences?.display?.compactMode ?? false,
        showWelcomeMessage: preferences.display?.showWelcomeMessage ?? member.preferences?.display?.showWelcomeMessage ?? true,
      },
    };

    return this.memberModel
      .findByIdAndUpdate(
        memberId,
        { $set: { preferences: updatedPreferences } },
        { new: true },
      )
      .exec();
  }

  async findByEmail(email: string): Promise<MemberDocument | null> {
    return this.memberModel
      .findOne({ email: email.toLowerCase(), isActive: true })
      .select('+password')
      .populate('role')
      .populate('additionalRoles')
      .populate('district', 'name type')
      .populate('unit', 'name type')
      .exec();
  }

  /**
   * A person can only hand out, or take away, roles at or below their own level,
   * and only on members who are not above them.
   */
  private async assertCanManageRole(
    actor: any,
    member: MemberDocument,
    roleIds: Array<string | Types.ObjectId>,
  ): Promise<void> {
    if (!actor) return;
    const ids = (list: any[]) =>
      (list || []).filter(Boolean).map((r: any) => String(r._id ?? r));
    const actorRoleIds = ids([actor.role, ...(actor.additionalRoles || [])]);
    const memberRoleIds = ids([member.role, ...(member.additionalRoles || [])]);
    const wanted = ids(roleIds);
    const roles = await this.memberModel.db
      .model('Role')
      .find({ _id: { $in: [...actorRoleIds, ...memberRoleIds, ...wanted] } })
      .select('level')
      .lean();
    const levelOf = new Map(roles.map((r: any) => [String(r._id), r.level ?? 0]));
    const top = (list: string[]) => Math.max(0, ...list.map((id) => levelOf.get(id) ?? 0));
    const actorLevel = top(actorRoleIds);
    if (top(wanted) > actorLevel) {
      throw new ForbiddenException('You cannot assign a role above your own level');
    }
    if (top(memberRoleIds) > actorLevel) {
      throw new ForbiddenException('You cannot change the roles of someone above your own level');
    }
  }

  async addRole(memberId: string, roleId: string, actor?: any): Promise<MemberDocument> {
    const member = await this.memberModel.findById(memberId);
    if (!member) {
      throw new NotFoundException('Member not found');
    }
    if (!Types.ObjectId.isValid(roleId)) {
      throw new BadRequestException('Invalid role ID');
    }
    await this.assertCanManageRole(actor, member, [roleId]);

    const roleObjectId = new Types.ObjectId(roleId);

    // Don't add if it's the primary role
    if (member.role && member.role.toString() === roleId) {
      throw new BadRequestException('This is already the primary role');
    }

    // Don't add duplicates
    if (member.additionalRoles?.some((r) => r.toString() === roleId)) {
      throw new BadRequestException('Role already assigned');
    }

    member.additionalRoles = [...(member.additionalRoles || []), roleObjectId];
    await member.save();

    const updated = await this.findById(memberId);
    if (!updated) {
      throw new NotFoundException('Member not found after update');
    }
    return updated;
  }

  async removeRole(memberId: string, roleId: string, actor?: any): Promise<MemberDocument> {
    const member = await this.memberModel.findById(memberId);
    if (!member) {
      throw new NotFoundException('Member not found');
    }
    if (Types.ObjectId.isValid(roleId)) {
      await this.assertCanManageRole(actor, member, [roleId]);
    }

    member.additionalRoles = (member.additionalRoles || []).filter(
      (r) => r.toString() !== roleId,
    );
    await member.save();

    const updated = await this.findById(memberId);
    if (!updated) {
      throw new NotFoundException('Member not found after update');
    }
    return updated;
  }

  async getScopedEvents(memberId: string): Promise<Types.ObjectId[]> {
    const member = await this.memberModel
      .findById(memberId)
      .select('scopedEventIds')
      .exec();
    if (!member) {
      throw new NotFoundException('Member not found');
    }
    return member.scopedEventIds || [];
  }

  async setScopedEvents(
    memberId: string,
    eventIds: string[],
  ): Promise<MemberDocument> {
    const member = await this.memberModel.findById(memberId);
    if (!member) {
      throw new NotFoundException('Member not found');
    }

    member.scopedEventIds = eventIds.map((id) => new Types.ObjectId(id));
    await member.save();

    const updated = await this.findById(memberId);
    if (!updated) {
      throw new NotFoundException('Member not found after update');
    }
    return updated;
  }

  async getScopedProducts(memberId: string): Promise<Types.ObjectId[]> {
    const member = await this.memberModel
      .findById(memberId)
      .select('scopedProductIds')
      .exec();
    if (!member) {
      throw new NotFoundException('Member not found');
    }
    return member.scopedProductIds || [];
  }

  async setScopedProducts(
    memberId: string,
    productIds: string[],
  ): Promise<MemberDocument> {
    const member = await this.memberModel.findById(memberId);
    if (!member) {
      throw new NotFoundException('Member not found');
    }

    member.scopedProductIds = productIds.map((id) => new Types.ObjectId(id));
    await member.save();

    const updated = await this.findById(memberId);
    if (!updated) {
      throw new NotFoundException('Member not found after update');
    }
    return updated;
  }

  async update(
    id: string,
    updateMemberDto: UpdateMemberDto,
    initiatedByUserId?: string,
  ): Promise<MemberDocument> {
    // Get the existing member to compare changes
    const existingMember = await this.memberModel
      .findById(id)
      .populate('district', 'name type')
      .populate('unit', 'name type')
      .exec();

    if (!existingMember) {
      throw new NotFoundException('Member not found');
    }

    // Check for duplicates when updating email or phone
    if (updateMemberDto.email || updateMemberDto.phone) {
      await this.checkForDuplicatesExcludingMember(
        id,
        updateMemberDto.email,
        updateMemberDto.phone,
      );
    }

    // Normalize email if provided
    if (updateMemberDto.email) {
      updateMemberDto.email = updateMemberDto.email.toLowerCase();
    }

    // Track exit/return transitions
    const exitStatuses = [MembershipStatus.LEFT, MembershipStatus.RELOCATED];
    if (
      updateMemberDto.membershipStatus &&
      updateMemberDto.membershipStatus !== existingMember.membershipStatus
    ) {
      if (exitStatuses.includes(updateMemberDto.membershipStatus)) {
        (updateMemberDto as any).previousStatus = existingMember.membershipStatus;
        if (!updateMemberDto.exitDate) {
          (updateMemberDto as any).exitDate = new Date();
        }
      } else if (exitStatuses.includes(existingMember.membershipStatus as MembershipStatus)) {
        (updateMemberDto as any).previousStatus = existingMember.membershipStatus;
        (updateMemberDto as any).exitDate = null;
        (updateMemberDto as any).exitReason = null;
      }
    }

    // Track if this is a first-time unit assignment
    const isFirstUnitAssignment = !existingMember.unit && !!updateMemberDto.unit;

    // If unit is being assigned, check if membership status needs to be upgraded to DC
    if (updateMemberDto.unit) {
      // Leadership statuses that should NOT be downgraded to DC
      const leadershipStatuses = [
        MembershipStatus.LXL,
        MembershipStatus.DIRECTOR,
        MembershipStatus.PASTOR,
        MembershipStatus.CAMPUS_PASTOR,
        MembershipStatus.SENIOR_PASTOR,
      ];

      // Auto-upgrade to DC if not already a leader (LXL or higher)
      if (!leadershipStatuses.includes(existingMember.membershipStatus as MembershipStatus)) {
        (updateMemberDto as any).membershipStatus = MembershipStatus.DC;
      }
    }

    const member = await this.memberModel
      .findByIdAndUpdate(
        id,
        { $set: updateMemberDto },
        { new: true, runValidators: true },
      )
      .populate('district', 'name type')
      .populate('unit', 'name type')
      .exec();

    if (!member) {
      throw new NotFoundException('Member not found');
    }

    if (
      updateMemberDto.membershipStatus &&
      updateMemberDto.membershipStatus !== existingMember.membershipStatus
    ) {
      await this.giveRoleForStatus(member).catch((err) =>
        this.logger.error(`Could not give ${member._id} the role for their new status`, err),
      );
    }

    // Log lifecycle events asynchronously (don't block the response)
    // Use the provided user ID or fall back to the member's own ID
    const effectiveInitiatorId = initiatedByUserId || member._id.toString();
    this.logMemberUpdateEvents(existingMember, member, updateMemberDto, isFirstUnitAssignment, effectiveInitiatorId).catch((err) => {
      this.logger.error('Error logging member update events:', err);
    });

    return member;
  }

  /**
   * Access is by role, never by status. So when a member's status changes
   * (someone is called into LXL, say), they are given the role that carries
   * that status: as their main role if they have none, otherwise as an extra
   * one. The role is the one whose slug is the status ("lxl") and that is
   * tagged with it; if there is no such role, nothing happens.
   */
  private async giveRoleForStatus(member: MemberDocument): Promise<void> {
    const status = member.membershipStatus;
    if (!status) return;
    const slug = String(status).toLowerCase().replace(/_/g, '-');
    const role = await this.rolesService.findBySlug(slug).catch(() => null);
    if (!role || !role.isActive || role.membershipStatusTag !== status) return;

    const roleId = (role as unknown as { _id: Types.ObjectId })._id;
    const given = await this.memberModel.updateOne(
      { _id: member._id, $or: [{ role: null }, { role: { $exists: false } }] },
      { $set: { role: roleId } },
    );
    if (given.modifiedCount === 0) {
      await this.memberModel.updateOne(
        { _id: member._id, role: { $ne: roleId } },
        { $addToSet: { additionalRoles: roleId } },
      );
    }
  }

  /**
   * Log lifecycle events for member updates
   */
  private async logMemberUpdateEvents(
    oldMember: MemberDocument,
    newMember: MemberDocument,
    updateMemberDto: UpdateMemberDto,
    isFirstUnitAssignment: boolean,
    initiatedBy: string,
  ): Promise<void> {
    const memberId = newMember._id.toString();

    // 1. Log isActive change (deactivation/reactivation)
    if (updateMemberDto.isActive !== undefined && oldMember.isActive !== updateMemberDto.isActive) {
      try {
        if (updateMemberDto.isActive === false) {
          await this.memberLifecycleService.logMemberDeactivation(
            memberId,
            'Member deactivated',
            initiatedBy,
          );
          this.logger.log(`Activity logged: Member deactivation for ${memberId}`);
        } else {
          await this.memberLifecycleService.logMemberReactivation(
            memberId,
            initiatedBy,
          );
          this.logger.log(`Activity logged: Member reactivation for ${memberId}`);
        }
      } catch (error) {
        this.logger.error(`Failed to log isActive change for ${memberId}:`, error);
      }
    }

    // 2. Log branch change (branch transfer)
    const oldBranchId = (oldMember.branch as any)?._id?.toString() || oldMember.branch?.toString();
    const newBranchId = updateMemberDto.branch?.toString();

    if (newBranchId && newBranchId !== oldBranchId) {
      try {
        const newBranch = await this.branchModel.findById(newBranchId);
        const oldBranch = oldBranchId ? await this.branchModel.findById(oldBranchId) : null;

        if (newBranch && oldBranch) {
          await this.memberLifecycleService.logBranchTransfer(
            memberId,
            oldBranchId,
            oldBranch.name,
            newBranchId,
            newBranch.name,
            initiatedBy,
          );
          this.logger.log(`Activity logged: Branch transfer for ${memberId}`);
        }
      } catch (error) {
        this.logger.error(`Failed to log branch transfer for ${memberId}:`, error);
      }
    }

    // 3. Log district change
    const oldDistrictId = (oldMember.district as any)?._id?.toString() || oldMember.district?.toString();
    const newDistrictId = updateMemberDto.district?.toString();

    if (newDistrictId && newDistrictId !== oldDistrictId) {
      try {
        const newDistrict = await this.groupModel.findById(newDistrictId);
        const oldDistrict = oldDistrictId ? await this.groupModel.findById(oldDistrictId) : null;

        if (newDistrict) {
          await this.memberLifecycleService.logDistrictAssignment(
            memberId,
            newDistrictId,
            newDistrict.name,
            initiatedBy,
            oldDistrictId,
            oldDistrict?.name,
          );
          this.logger.log(`Activity logged: District change for ${memberId}`);
        }
      } catch (error) {
        this.logger.error(`Failed to log district change for ${memberId}:`, error);
      }
    }

    // 4. Log unit change
    const oldUnitId = (oldMember.unit as any)?._id?.toString() || oldMember.unit?.toString();
    const newUnitId = updateMemberDto.unit?.toString();

    if (newUnitId && newUnitId !== oldUnitId) {
      try {
        const newUnit = await this.groupModel.findById(newUnitId);
        const oldUnit = oldUnitId ? await this.groupModel.findById(oldUnitId) : null;

        if (newUnit) {
          await this.memberLifecycleService.logUnitAssignment(
            memberId,
            newUnitId,
            newUnit.name,
            initiatedBy,
            oldUnitId,
            oldUnit?.name,
            isFirstUnitAssignment, // Mark as DC enrollment if first unit
          );
          this.logger.log(`Activity logged: Unit change for ${memberId}`);
        }
      } catch (error) {
        this.logger.error(`Failed to log unit change for ${memberId}:`, error);
      }
    }

    // 5. Log membership status change
    const oldStatus = oldMember.membershipStatus;
    const newStatus = updateMemberDto.membershipStatus || (newMember as any).membershipStatus;

    if (newStatus && oldStatus !== newStatus) {
      try {
        await this.memberLifecycleService.logMembershipStatusChange(
          memberId,
          oldStatus,
          newStatus,
          initiatedBy,
          'Membership status updated',
        );
        this.logger.log(`Activity logged: Membership status change for ${memberId}`);
      } catch (error) {
        this.logger.error(`Failed to log membership status change for ${memberId}:`, error);
      }
    }
  }

  private async checkForDuplicatesExcludingMember(
    excludeMemberId: string,
    email?: string,
    phone?: string,
  ): Promise<void> {
    if (!email && !phone) return;

    const query: any = {
      isActive: true,
      _id: { $ne: excludeMemberId },
    };

    const orConditions: any[] = [];
    if (email) orConditions.push({ email: email.toLowerCase() });
    if (phone) orConditions.push({ phone: phone });

    if (orConditions.length > 0) {
      query.$or = orConditions;
    }

    const existingMembers = await this.memberModel
      .find(query)
      .select('firstName lastName email phone membershipStatus dateJoined')
      .limit(50)
      .exec();

    if (existingMembers.length > 0) {
      const duplicateInfo = existingMembers.map((member) => {
        const duplicateFields: string[] = [];
        if (email && member.email === email.toLowerCase())
          duplicateFields.push('email');
        if (phone && member.phone === phone) duplicateFields.push('phone');

        return {
          id: member._id,
          name: `${member.firstName} ${member.lastName}`,
          duplicateFields,
          membershipStatus: member.membershipStatus,
          dateJoined: member.dateJoined,
        };
      });

      throw new BadRequestException({
        message: 'Duplicate data found',
        duplicates: duplicateInfo,
        suggestion: 'Please review existing records or merge them instead',
      });
    }
  }

  // District and Unit Management
  async assignToDistrict(
    memberId: string,
    districtId: string,
  ): Promise<MemberDocument> {
    // Validate that districtId is a valid district
    const district = await this.groupModel.findById(districtId);
    if (!district) {
      throw new NotFoundException(`District with ID ${districtId} not found`);
    }
    if (district.type !== GroupType.DISTRICT) {
      throw new BadRequestException(
        `Group with ID ${districtId} is not a district (type: ${district.type})`,
      );
    }

    const member = await this.memberModel
      .findByIdAndUpdate(
        memberId,
        { $set: { district: districtId } },
        { new: true },
      )
      .populate('district', 'name type');

    if (!member) {
      throw new NotFoundException('Member not found');
    }

    return member;
  }

  async assignToUnit(
    memberId: string,
    unitId: string,
  ): Promise<MemberDocument> {
    // Validate that unitId is a valid unit
    const unit = await this.groupModel.findById(unitId);
    if (!unit) {
      throw new NotFoundException(`Unit with ID ${unitId} not found`);
    }
    if (unit.type !== GroupType.UNIT) {
      throw new BadRequestException(
        `Group with ID ${unitId} is not a unit (type: ${unit.type})`,
      );
    }

    const member = await this.memberModel.findById(memberId);
    if (!member) {
      throw new NotFoundException('Member not found');
    }

    // Leadership statuses that should NOT be downgraded to DC
    const leadershipStatuses = [
      MembershipStatus.LXL,
      MembershipStatus.DIRECTOR,
      MembershipStatus.PASTOR,
      MembershipStatus.CAMPUS_PASTOR,
      MembershipStatus.SENIOR_PASTOR,
    ];

    // Update unit
    member.unit = new Types.ObjectId(unitId);

    // Auto-upgrade to DC if not already a leader (LXL or higher)
    if (!leadershipStatuses.includes(member.membershipStatus as MembershipStatus)) {
      member.membershipStatus = MembershipStatus.DC;
    }

    await member.save();

    // Return with populated unit
    return this.memberModel
      .findById(memberId)
      .populate('unit', 'name type')
      .exec() as Promise<MemberDocument>;
  }

  async markFoundationClassCompleted(memberId: string): Promise<MemberDocument> {
    const member = await this.memberModel.findByIdAndUpdate(
      memberId,
      {
        $set: {
          'spiritualJourney.foundationClass.completed': true,
          'spiritualJourney.foundationClass.completionDate': new Date(),
        },
      },
      { new: true },
    );

    if (!member) {
      throw new NotFoundException('Member not found');
    }

    return member;
  }

  async removeFromUnit(memberId: string): Promise<MemberDocument> {
    const member = await this.memberModel.findByIdAndUpdate(
      memberId,
      { $unset: { unit: 1 } },
      { new: true },
    );

    if (!member) {
      throw new NotFoundException('Member not found');
    }

    return member;
  }

  // Analytics and Reports
  async getMemberStats(
    branchFilterContext?: BranchFilterContext,
    dateFrom?: string,
    dateTo?: string,
  ): Promise<any> {
    // Build base filter with branch filtering
    let baseFilter: any = { isActive: true, accountType: { $ne: AccountType.OPERATIONAL } };

    if (branchFilterContext) {
      const branchFilter = this.branchAccessService.getBranchFilter(branchFilterContext);
      if (branchFilter.shouldFilter && branchFilter.branchId) {
        const branchIdString = branchFilter.branchId.toString();
        // Match both ObjectId and string representations
        baseFilter.branch = { $in: [branchFilter.branchId, branchIdString] };
      }
    }

    // Add date range filter for dateJoined
    if (dateFrom || dateTo) {
      baseFilter.dateJoined = {};
      if (dateFrom) {
        baseFilter.dateJoined.$gte = new Date(dateFrom);
      }
      if (dateTo) {
        // Add 1 day to include the end date fully
        const endDate = new Date(dateTo);
        endDate.setDate(endDate.getDate() + 1);
        baseFilter.dateJoined.$lte = endDate;
      }
    }

    const [
      statusStats,
      genderStats,
      districtStats,
      unitStats,
      ageStats,
      leadershipStats,
      totalMembers,
    ] = await Promise.all([
      // Status distribution
      this.memberModel.aggregate([
        { $match: baseFilter },
        { $group: { _id: '$membershipStatus', count: { $sum: 1 } } },
      ]),

      // Gender distribution
      this.memberModel.aggregate([
        { $match: baseFilter },
        { $group: { _id: '$gender', count: { $sum: 1 } } },
      ]),

      // District distribution
      this.memberModel.aggregate([
        { $match: { ...baseFilter, district: { $exists: true, $ne: null } } },
        {
          $addFields: {
            districtObjectId: { $toObjectId: '$district' },
          },
        },
        {
          $lookup: {
            from: 'groups',
            localField: 'districtObjectId',
            foreignField: '_id',
            as: 'districtInfo',
          },
        },
        { $unwind: { path: '$districtInfo', preserveNullAndEmptyArrays: false } },
        {
          $group: {
            _id: '$districtInfo.name',
            count: { $sum: 1 },
            districtId: { $first: '$district' },
          },
        },
        { $sort: { count: -1 } },
        { $limit: 20 }, // Limit to top 20 districts
      ]),

      // Unit distribution
      this.memberModel.aggregate([
        { $match: { ...baseFilter, unit: { $exists: true, $ne: null } } },
        {
          $addFields: {
            unitObjectId: { $toObjectId: '$unit' },
          },
        },
        {
          $lookup: {
            from: 'groups',
            localField: 'unitObjectId',
            foreignField: '_id',
            as: 'unitInfo',
          },
        },
        { $unwind: '$unitInfo' },
        {
          $group: {
            _id: '$unitInfo.name',
            count: { $sum: 1 },
            unitId: { $first: '$unit' },
          },
        },
        { $sort: { count: -1 } },
      ]),

      // Age distribution
      this.memberModel.aggregate([
        { $match: baseFilter },
        {
          $project: {
            age: {
              $floor: {
                $divide: [
                  { $subtract: [new Date(), '$dateOfBirth'] },
                  31557600000, // milliseconds in a year
                ],
              },
            },
          },
        },
        {
          $bucket: {
            groupBy: '$age',
            boundaries: [0, 18, 30, 45, 60, 100],
            default: 'Unknown',
            output: { count: { $sum: 1 } },
          },
        },
      ]),

      // Leadership distribution (DC, LXL, DIRECTOR, PASTOR, CAMPUS_PASTOR, SENIOR_PASTOR)
      this.memberModel.aggregate([
        {
          $match: {
            ...baseFilter,
            membershipStatus: {
              $in: ['DC', 'LXL', 'DIRECTOR', 'PASTOR', 'CAMPUS_PASTOR', 'SENIOR_PASTOR'],
            },
          },
        },
        { $group: { _id: '$membershipStatus', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),

      // Total count
      this.memberModel.countDocuments(baseFilter),
    ]);

    const membersWithoutUnits = await this.memberModel.countDocuments({
      ...baseFilter,
      $or: [{ unit: null }, { unit: { $exists: false } }],
    });

    return {
      total: totalMembers,
      byStatus: statusStats,
      byGender: genderStats,
      byDistrict: districtStats,
      byUnit: unitStats,
      byAge: ageStats,
      byLeadership: leadershipStats,
      membersWithoutUnits,
      unitAssignmentRate:
        totalMembers > 0
          ? Math.round(
              ((totalMembers - membersWithoutUnits) / totalMembers) * 100,
            )
          : 0,
    };
  }

  async getDistrictMembers(districtId: string): Promise<MemberDocument[]> {
    return this.memberModel
      .find({ district: districtId, isActive: true, accountType: { $ne: AccountType.OPERATIONAL } })
      .sort({ firstName: 1, lastName: 1 })
      .limit(5000);
  }

  async getUnitMembers(unitId: string): Promise<MemberDocument[]> {
    return this.memberModel
      .find({ unit: unitId, isActive: true, accountType: { $ne: AccountType.OPERATIONAL } })
      .sort({ firstName: 1, lastName: 1 })
      .limit(5000);
  }

  async getNewMembersThisMonth(): Promise<MemberDocument[]> {
    const startOfMonth = new Date(
      new Date().getFullYear(),
      new Date().getMonth(),
      1,
    );

    return this.memberModel
      .find({
        dateJoined: { $gte: startOfMonth },
        isActive: true,
        accountType: { $ne: AccountType.OPERATIONAL },
      })
      .populate('district', 'name')
      .populate('unit', 'name')
      .sort({ dateJoined: -1 })
      .limit(20);
  }

  async getBirthdaysThisWeek(): Promise<MemberDocument[]> {
    const today = new Date();
    const nextWeek = new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000);

    return this.memberModel.aggregate([
      {
        $addFields: {
          birthdayThisYear: {
            $dateFromParts: {
              year: today.getFullYear(),
              month: { $month: '$dateOfBirth' },
              day: { $dayOfMonth: '$dateOfBirth' },
            },
          },
        },
      },
      {
        $match: {
          birthdayThisYear: {
            $gte: today,
            $lte: nextWeek,
          },
          isActive: true,
          accountType: { $ne: AccountType.OPERATIONAL },
        },
      },
      {
        $lookup: {
          from: 'groups',
          localField: 'district',
          foreignField: '_id',
          as: 'district',
        },
      },
      {
        $sort: { birthdayThisYear: 1 },
      },
    ]);
  }

  /**
   * Get members whose birthday is today
   */
  async getBirthdaysToday(branchId?: string): Promise<MemberDocument[]> {
    const today = new Date();
    const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const endOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59, 999);

    const matchStage: any = {
      birthdayThisYear: {
        $gte: startOfDay,
        $lte: endOfDay,
      },
      isActive: true,
      accountType: { $ne: AccountType.OPERATIONAL },
    };

    if (branchId) {
      matchStage.branch = new Types.ObjectId(branchId);
    }

    return this.memberModel.aggregate([
      {
        $addFields: {
          birthdayThisYear: {
            $dateFromParts: {
              year: today.getFullYear(),
              month: { $month: '$dateOfBirth' },
              day: { $dayOfMonth: '$dateOfBirth' },
            },
          },
        },
      },
      {
        $match: matchStage,
      },
      {
        $lookup: {
          from: 'groups',
          localField: 'district',
          foreignField: '_id',
          as: 'district',
        },
      },
      {
        $lookup: {
          from: 'branches',
          localField: 'branch',
          foreignField: '_id',
          as: 'branch',
        },
      },
      {
        $unwind: { path: '$district', preserveNullAndEmptyArrays: true },
      },
      {
        $unwind: { path: '$branch', preserveNullAndEmptyArrays: true },
      },
    ]);
  }

  /**
   * Get members whose birthday is in N days
   */
  async getBirthdaysInDays(days: number, branchId?: string): Promise<MemberDocument[]> {
    const today = new Date();
    const targetDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
    const startOfTargetDay = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate());
    const endOfTargetDay = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate(), 23, 59, 59, 999);

    const matchStage: any = {
      birthdayThisYear: {
        $gte: startOfTargetDay,
        $lte: endOfTargetDay,
      },
      isActive: true,
    };

    if (branchId) {
      matchStage.branch = new Types.ObjectId(branchId);
    }

    return this.memberModel.aggregate([
      {
        $addFields: {
          birthdayThisYear: {
            $dateFromParts: {
              year: targetDate.getFullYear(),
              month: { $month: '$dateOfBirth' },
              day: { $dayOfMonth: '$dateOfBirth' },
            },
          },
        },
      },
      {
        $match: matchStage,
      },
      {
        $lookup: {
          from: 'groups',
          localField: 'district',
          foreignField: '_id',
          as: 'district',
        },
      },
      {
        $lookup: {
          from: 'branches',
          localField: 'branch',
          foreignField: '_id',
          as: 'branch',
        },
      },
      {
        $unwind: { path: '$district', preserveNullAndEmptyArrays: true },
      },
      {
        $unwind: { path: '$branch', preserveNullAndEmptyArrays: true },
      },
    ]);
  }

  async deactivate(id: string): Promise<MemberDocument> {
    const member = await this.memberModel.findByIdAndUpdate(
      id,
      { $set: { isActive: false } },
      { new: true },
    );

    if (!member) {
      throw new NotFoundException('Member not found');
    }

    return member;
  }

  async activate(id: string): Promise<MemberDocument> {
    const member = await this.memberModel.findByIdAndUpdate(
      id,
      { $set: { isActive: true } },
      { new: true },
    );

    if (!member) {
      throw new NotFoundException('Member not found');
    }

    return member;
  }

  async remove(id: string): Promise<void> {
    const result = await this.memberModel.deleteOne({ _id: id });
    if (result.deletedCount === 0) {
      throw new NotFoundException('Member not found');
    }
  }

  /**
   * Delete many members in a single operation. Returns how many were requested
   * vs. actually removed (ids that no longer exist are simply skipped).
   */
  async bulkRemove(
    ids: string[],
  ): Promise<{ requested: number; deleted: number }> {
    const uniqueIds = Array.from(new Set(ids));
    const result = await this.memberModel.deleteMany({
      _id: { $in: uniqueIds },
    });
    return { requested: uniqueIds.length, deleted: result.deletedCount ?? 0 };
  }

  async searchMembers(query: string): Promise<MemberDocument[]> {
    const searchRegex = new RegExp(escapeRegex(query), 'i');

    return this.memberModel
      .find({
        $or: [
          { firstName: { $regex: searchRegex } },
          { lastName: { $regex: searchRegex } },
          { email: { $regex: searchRegex } },
          { phone: { $regex: searchRegex } },
        ],
        isActive: true,
        accountType: { $ne: AccountType.OPERATIONAL },
      })
      .populate('district', 'name')
      .populate('unit', 'name')
      .sort({ createdAt: -1 })
      .limit(10)
      .select('firstName lastName email phone membershipStatus district unit')
      .exec();
  }

  async bulkOperation(
    csvContent: string,
    options: BulkMemberOperationDto,
  ): Promise<BulkMemberResultDto> {
    const {
      operationType,
      identifierField = 'email',
      defaultDistrict,
      defaultUnit,
      ...bulkOptions
    } = options;

    // Determine mapping configuration based on operation type
    const mappingConfig =
      operationType === BulkOperationType.CREATE
        ? MemberCSVMappingUtil.getCreateMappingConfig()
        : MemberCSVMappingUtil.getUpdateMappingConfig();

    // Set up default values
    const defaultValues: any = {};
    if (defaultDistrict) defaultValues.district = defaultDistrict;
    if (defaultUnit) defaultValues.unit = defaultUnit;

    const dtoClass =
      operationType === BulkOperationType.CREATE
        ? CreateMemberDto
        : UpdateMemberDto;

    const result = await BulkOperationUtil.processBulkOperation(
      csvContent,
      dtoClass as new () => CreateMemberDto,
      mappingConfig,
      (dto: CreateMemberDto) => this.createSafe(dto),
      (identifier: any, dto: Partial<UpdateMemberDto>) =>
        this.updateSafe(identifier, dto),
      (identifier: any) => this.findByIdentifier(identifier, identifierField),
      {
        ...bulkOptions,
        operationType,
        identifierField,
        defaultValues,
      },
    );

    return {
      ...result,
      successfulRecords: result.successfulRecords,
    };
  }

  private async createSafe(
    createMemberDto: CreateMemberDto,
  ): Promise<MemberDocument> {
    // Process nested objects
    const processedDto =
      MemberCSVMappingUtil.postProcessMappedData(createMemberDto);

    // Check for exact duplicates in bulk operations (all four fields must match)
    try {
      await this.checkForExactDuplicate(
        processedDto.firstName,
        processedDto.lastName,
        processedDto.email,
        processedDto.phone,
      );
    } catch (error) {
      // For bulk operations, we'll log duplicates but continue processing
      throw new Error(`Duplicate found: ${error.message}`);
    }

    // Validate district assignment
    if (!processedDto.district) {
      throw new Error('Every member must be assigned to a district');
    }

    // Determine membership status: if assigned to a unit, upgrade to DC unless already LXL or higher
    let membershipStatus = processedDto.membershipStatus || MembershipStatus.MEMBER;
    if (processedDto.unit) {
      const leadershipStatuses = [
        MembershipStatus.LXL,
        MembershipStatus.DIRECTOR,
        MembershipStatus.PASTOR,
        MembershipStatus.CAMPUS_PASTOR,
        MembershipStatus.SENIOR_PASTOR,
      ];
      if (!leadershipStatuses.includes(membershipStatus as MembershipStatus)) {
        membershipStatus = MembershipStatus.DC;
      }
    }

    const member = new this.memberModel({
      ...processedDto,
      email: processedDto.email.toLowerCase(),
      membershipStatus,
      dateJoined: processedDto.dateJoined || new Date(),
      familyMembers: processedDto.familyMembers || [],
      ministries: processedDto.ministries || [],
      skills: processedDto.skills || [],
      additionalGroups: processedDto.additionalGroups || [],
      children: processedDto.children || [],
      isActive: true,
    });

    return member.save();
  }

  private async updateSafe(
    identifier: any,
    updateMemberDto: Partial<UpdateMemberDto>,
  ): Promise<MemberDocument> {
    // Process nested objects
    const processedDto =
      MemberCSVMappingUtil.postProcessMappedData(updateMemberDto);

    // Normalize email if provided
    if (processedDto.email) {
      processedDto.email = processedDto.email.toLowerCase();
    }

    const member = await this.memberModel.findOneAndUpdate(
      { email: identifier },
      { $set: processedDto },
      { new: true, runValidators: true },
    );

    if (!member) {
      throw new Error(`Member with ${identifier} not found`);
    }

    return member;
  }

  private async findByIdentifier(
    identifier: any,
    identifierField: string,
  ): Promise<MemberDocument | null> {
    const query: any = {};
    query[identifierField] = identifier;

    return this.memberModel.findOne(query);
  }

  generateMemberCSVTemplate(operationType: 'create' | 'update'): string {
    return MemberCSVMappingUtil.generateSampleCSV(operationType);
  }

  async updateLastLogin(memberId: string): Promise<MemberDocument> {
    const member = await this.memberModel.findByIdAndUpdate(
      memberId,
      { $set: { lastLogin: new Date() } },
      { new: true },
    );

    if (!member) {
      throw new NotFoundException(`Member with ID ${memberId} not found`);
    }

    return member;
  }

  async saveLastVisitedRoute(memberId: string, route: string): Promise<void> {
    await this.memberModel.updateOne(
      { _id: memberId },
      { $set: { lastVisitedRoute: route } },
    );
  }

  async updateAccessFields(
    memberId: string,
    updateData: {
      systemRoles?: string[];
      unitType?: string;
      unit?: string;
      district?: string;
    },
  ): Promise<MemberDocument> {
    const member = await this.memberModel.findById(memberId);

    if (!member) {
      throw new NotFoundException(`Member with ID ${memberId} not found`);
    }

    // --- Update system roles ---
    if (updateData.systemRoles) {
      member.systemRoles = updateData.systemRoles as any;
    }

    // --- Update structure fields (district/unit/unitType) ---
    if (updateData.unitType) {
      member.unitType = updateData.unitType as any;
    }
    if (updateData.unit) {
      member.unit = new Types.ObjectId(updateData.unit);

      // Leadership statuses that should NOT be downgraded to DC
      const leadershipStatuses = [
        MembershipStatus.LXL,
        MembershipStatus.DIRECTOR,
        MembershipStatus.PASTOR,
        MembershipStatus.CAMPUS_PASTOR,
        MembershipStatus.SENIOR_PASTOR,
      ];

      // Auto-upgrade to DC if not already a leader (LXL or higher)
      if (!leadershipStatuses.includes(member.membershipStatus as MembershipStatus)) {
        member.membershipStatus = MembershipStatus.DC;
      }
    }
    if (updateData.district) {
      member.district = new Types.ObjectId(updateData.district);
    }

    await member.save();
    return member;
  }

  /**
   * Assign a single role to a member (NEW PERMISSION SYSTEM)
   * Also updates the member's membershipStatus based on the role's membershipStatusTag
   */
  async assignRole(memberId: string, roleId: string, actor?: any): Promise<MemberDocument> {
    if (!Types.ObjectId.isValid(memberId)) {
      throw new BadRequestException('Invalid member ID');
    }

    if (!Types.ObjectId.isValid(roleId)) {
      throw new BadRequestException('Invalid role ID');
    }

    const member = await this.memberModel.findById(memberId);

    if (!member) {
      throw new NotFoundException(`Member with ID ${memberId} not found`);
    }

    await this.assertCanManageRole(actor, member, [roleId]);

    // Fetch the role to check for membershipStatusTag
    const role = await this.rolesService.findById(roleId, false);

    member.role = new Types.ObjectId(roleId);

    // If the role has a membershipStatusTag, update the member's membershipStatus
    if (role.membershipStatusTag) {
      member.membershipStatus = role.membershipStatusTag;
    }

    await member.save();

    const updatedMember = await this.findById(memberId); // Return with populated role

    if (!updatedMember) {
      throw new NotFoundException(`Member with ID ${memberId} not found after update`);
    }

    return updatedMember;
  }

  // PASSWORD RESET METHODS
  async setPasswordResetOtp(email: string, otp: string): Promise<void> {
    try {
      const member = await this.memberModel.findOne({
        email: email.toLowerCase(),
        isActive: true,
      });

      if (!member) {
        throw new NotFoundException('Member not found');
      }

      // Set OTP to expire in 15 minutes
      const expirationTime = new Date();
      expirationTime.setMinutes(expirationTime.getMinutes() + 15);

      // Use updateOne to bypass validation issues with members that might not have passwords
      const result = await this.memberModel.updateOne(
        { _id: member._id },
        {
          $set: {
            resetPasswordOtp: otp,
            resetPasswordOtpExpires: expirationTime,
          },
        },
      );

      if (result.matchedCount === 0) {
        throw new NotFoundException('Member not found for update');
      }
    } catch (error) {
      this.logger.error('Error in setPasswordResetOtp:', error);
      if (error instanceof NotFoundException) {
        throw error;
      }
      throw new BadRequestException('Failed to set password reset OTP');
    }
  }

  async verifyPasswordResetOtp(email: string, otp: string): Promise<boolean> {
    const member = await this.memberModel.findOne({
      email: email.toLowerCase(),
      isActive: true,
    });

    if (
      !member ||
      !member.resetPasswordOtp ||
      !member.resetPasswordOtpExpires
    ) {
      return false;
    }

    // Check if OTP has expired
    if (new Date() > member.resetPasswordOtpExpires) {
      // Clear expired OTP
      member.resetPasswordOtp = undefined;
      member.resetPasswordOtpExpires = undefined;
      await member.save();
      return false;
    }

    return member.resetPasswordOtp === otp;
  }

  async resetPassword(
    email: string,
    otp: string,
    newPassword: string,
  ): Promise<void> {
    const member = await this.memberModel.findOne({
      email: email.toLowerCase(),
      isActive: true,
    });

    if (!member) {
      throw new NotFoundException('Member not found');
    }

    // Verify OTP
    const isOtpValid = await this.verifyPasswordResetOtp(email, otp);
    if (!isOtpValid) {
      throw new BadRequestException('Invalid or expired OTP');
    }

    const bcrypt = await import('bcryptjs');
    const hashedPassword = await bcrypt.hash(newPassword, 10);

    await this.memberModel.updateOne(
      { _id: member._id },
      {
        $set: { password: hashedPassword },
        $unset: { resetPasswordOtp: 1, resetPasswordOtpExpires: 1 },
      },
    );
  }

  /**
   * Reset password using a token (from email link)
   */
  async resetPasswordWithToken(token: string, newPassword: string): Promise<void> {
    // Find member by reset token
    const member = await this.memberModel.findOne({
      resetPasswordOtp: token,
      isActive: true,
    });

    if (!member) {
      throw new BadRequestException('Invalid or expired reset link');
    }

    // Check if token has expired
    if (!member.resetPasswordOtpExpires || new Date() > member.resetPasswordOtpExpires) {
      await this.memberModel.updateOne(
        { _id: member._id },
        { $unset: { resetPasswordOtp: 1, resetPasswordOtpExpires: 1 } },
      );
      throw new BadRequestException('Reset link has expired. Please request a new one.');
    }

    // Use updateOne to bypass full-document validation (password field has
    // select: false, so .save() would fail required-field validation).
    const bcrypt = await import('bcryptjs');
    const hashedPassword = await bcrypt.hash(newPassword, 10);

    await this.memberModel.updateOne(
      { _id: member._id },
      {
        $set: { password: hashedPassword },
        $unset: { resetPasswordOtp: 1, resetPasswordOtpExpires: 1 },
      },
    );
  }

  /**
   * Verify if a reset token is valid (for frontend validation)
   */
  async verifyResetToken(token: string): Promise<{ valid: boolean; email?: string }> {
    const member = await this.memberModel.findOne({
      resetPasswordOtp: token,
      isActive: true,
    });

    if (!member || !member.resetPasswordOtpExpires) {
      return { valid: false };
    }

    if (new Date() > member.resetPasswordOtpExpires) {
      return { valid: false };
    }

    return { valid: true, email: member.email };
  }

  async clearPasswordResetOtp(email: string): Promise<void> {
    const member = await this.memberModel.findOne({
      email: email.toLowerCase(),
      isActive: true,
    });

    if (member) {
      member.resetPasswordOtp = undefined;
      member.resetPasswordOtpExpires = undefined;
      await member.save();
    }
  }

  // ============================================
  // MASTER BULK IMPORT
  // Creates members, districts, units, and assigns leadership
  // ============================================

  /**
   * Master bulk import - creates members with their districts, units, and leadership assignments
   * This is the comprehensive import that can create the entire church structure from a spreadsheet
   */
  async bulkImportMaster(
    dto: BulkImportMasterDto,
  ): Promise<BulkImportMasterResultDto> {
    const result: BulkImportMasterResultDto = {
      totalProcessed: 0,
      membersCreated: 0,
      membersSkipped: 0,
      branchesCreated: 0,
      districtsCreated: 0,
      unitsCreated: 0,
      districtPastorsAssigned: 0,
      unitHeadsAssigned: 0,
      errors: [],
      createdMemberIds: [],
    };

    // Generate secure default password if not provided
    // IMPORTANT: If using bulk import, consider providing a strong password
    // and sending it to users via email
    let defaultPassword = dto.defaultPassword;
    if (!defaultPassword) {
      defaultPassword = generateDefaultPassword();
      this.logger.warn(
        `No default password provided for bulk import. Generated secure password: ${defaultPassword}. ` +
        `IMPORTANT: Share this password with imported users securely and require them to change it on first login.`,
      );
    }

    const { members, skipExisting = true } = dto;

    // Get default member role
    const memberRole = await this.rolesService.findBySlug('member');
    const districtPastorRole = await this.rolesService.findBySlug('district-pastor');
    const unitHeadRole = await this.rolesService.findBySlug('unit-head');

    if (!memberRole) {
      throw new BadRequestException('Default member role not found. Please run seed:admin first.');
    }

    // Cache for branches, districts and units to avoid duplicate lookups/creations
    const branchCache = new Map<string, Types.ObjectId>();
    const districtCache = new Map<string, Types.ObjectId>();
    const unitCache = new Map<string, Types.ObjectId>();

    // Track leadership assignments to process after all members are created
    const leadershipAssignments: Array<{
      memberId: Types.ObjectId;
      memberEmail: string;
      districtName?: string;
      unitName?: string;
      isDistrictPastor: boolean;
      isUnitHead: boolean;
      isAssistantUnitHead: boolean;
    }> = [];

    // Hash the default password once
    const bcrypt = await import('bcryptjs');
    const hashedPassword = await bcrypt.hash(defaultPassword, 10);

    // Process each member
    for (let i = 0; i < members.length; i++) {
      const row = members[i];
      result.totalProcessed++;

      try {
        // Check if member already exists
        const existingMember = await this.memberModel.findOne({
          email: row.email.toLowerCase(),
        });

        if (existingMember) {
          if (skipExisting) {
            result.membersSkipped++;
            continue;
          } else {
            result.errors.push({
              row: i + 1,
              email: row.email,
              error: 'Member with this email already exists',
            });
            continue;
          }
        }

        // Get or create branch first (required for each member)
        const branchId = await this.getOrCreateBranch(
          row.branchName,
          branchCache,
          result,
        );

        // Get or create district
        let districtId: Types.ObjectId | undefined;
        if (row.districtName) {
          districtId = await this.getOrCreateGroup(
            row.districtName,
            GroupType.DISTRICT,
            branchId.toString(),
            districtCache,
            result,
          );
        }

        // Get or create unit
        let unitId: Types.ObjectId | undefined;
        if (row.unitName) {
          unitId = await this.getOrCreateGroup(
            row.unitName,
            GroupType.UNIT,
            branchId.toString(),
            unitCache,
            result,
          );
        }

        // Determine initial role
        let roleId = (memberRole as any)._id;
        let membershipStatus = row.membershipStatus || MembershipStatus.MEMBER;

        // If they're a leader, upgrade their role and status
        if (row.isDistrictPastor && districtPastorRole) {
          roleId = (districtPastorRole as any)._id;
          if (membershipStatus === MembershipStatus.MEMBER || membershipStatus === MembershipStatus.DC) {
            membershipStatus = MembershipStatus.LXL;
          }
        } else if ((row.isUnitHead || row.isAssistantUnitHead) && unitHeadRole) {
          roleId = (unitHeadRole as any)._id;
          if (membershipStatus === MembershipStatus.MEMBER) {
            membershipStatus = MembershipStatus.DC;
          }
        } else if (unitId) {
          // Regular member with unit assignment gets DC status
          if (membershipStatus === MembershipStatus.MEMBER) {
            membershipStatus = MembershipStatus.DC;
          }
        }

        // Validate and parse date of birth
        let dateOfBirth: Date | undefined;
        if (row.dateOfBirth) {
          dateOfBirth = new Date(row.dateOfBirth);
          if (isNaN(dateOfBirth.getTime())) {
            dateOfBirth = new Date('1990-01-01'); // Default if invalid
          }
        } else {
          dateOfBirth = new Date('1990-01-01'); // Default
        }

        // Create the member
        const newMember = new this.memberModel({
          firstName: row.firstName.trim(),
          lastName: row.lastName.trim(),
          email: row.email.toLowerCase().trim(),
          phone: row.phone.trim(),
          password: hashedPassword,
          dateOfBirth,
          gender: row.gender,
          maritalStatus: row.maritalStatus || 'single',
          membershipStatus,
          role: roleId,
          branch: branchId,
          district: districtId,
          unit: unitId,
          isActive: true,
          dateJoined: row.dateJoined ? new Date(row.dateJoined) : new Date(),
          occupation: row.occupation,
          notes: row.notes,
          address: {
            street: row.street || '',
            city: row.city || '',
            state: row.state || 'Lagos',
            country: 'Nigeria',
          },
        });

        await newMember.save();
        result.membersCreated++;
        result.createdMemberIds.push(newMember._id.toString());

        // Add member to district
        if (districtId) {
          await this.groupModel.findByIdAndUpdate(districtId, {
            $addToSet: { members: newMember._id },
            $inc: { currentMemberCount: 1 },
          });
        }

        // Add member to unit
        if (unitId) {
          await this.groupModel.findByIdAndUpdate(unitId, {
            $addToSet: { members: newMember._id },
            $inc: { currentMemberCount: 1 },
          });
        }

        // Track leadership assignments for later
        if (row.isDistrictPastor || row.isUnitHead || row.isAssistantUnitHead) {
          leadershipAssignments.push({
            memberId: newMember._id,
            memberEmail: row.email,
            districtName: row.districtName,
            unitName: row.unitName,
            isDistrictPastor: row.isDistrictPastor || false,
            isUnitHead: row.isUnitHead || false,
            isAssistantUnitHead: row.isAssistantUnitHead || false,
          });
        }
      } catch (error) {
        result.errors.push({
          row: i + 1,
          email: row.email,
          error: error.message || 'Unknown error',
        });
      }
    }

    // Process leadership assignments
    for (const assignment of leadershipAssignments) {
      try {
        // Assign district pastor
        if (assignment.isDistrictPastor && assignment.districtName) {
          const districtId = districtCache.get(assignment.districtName);
          if (districtId) {
            await this.groupModel.findByIdAndUpdate(districtId, {
              $set: { districtPastor: assignment.memberId },
            });

            // Update member's assignedDistricts
            await this.memberModel.findByIdAndUpdate(assignment.memberId, {
              $addToSet: { assignedDistricts: districtId },
            });

            result.districtPastorsAssigned++;
          }
        }

        // Assign unit head
        if (assignment.isUnitHead && assignment.unitName) {
          const unitId = unitCache.get(assignment.unitName);
          if (unitId) {
            await this.groupModel.findByIdAndUpdate(unitId, {
              $set: { unitHead: assignment.memberId },
            });
            result.unitHeadsAssigned++;
          }
        }

        // Assign assistant unit head
        if (assignment.isAssistantUnitHead && assignment.unitName) {
          const unitId = unitCache.get(assignment.unitName);
          if (unitId) {
            await this.groupModel.findByIdAndUpdate(unitId, {
              $set: { assistantUnitHead: assignment.memberId },
            });
          }
        }
      } catch (error) {
        result.errors.push({
          row: 0,
          email: assignment.memberEmail,
          error: `Leadership assignment failed: ${error.message}`,
        });
      }
    }

    return result;
  }

  /**
   * Helper: Get or create a branch by name
   */
  private async getOrCreateBranch(
    name: string,
    cache: Map<string, Types.ObjectId>,
    result: BulkImportMasterResultDto,
  ): Promise<Types.ObjectId> {
    // Check cache first
    const cacheKey = name.toLowerCase().trim();
    if (cache.has(cacheKey)) {
      return cache.get(cacheKey)!;
    }

    // Try to find existing branch
    let branch = await this.branchModel.findOne({
      name: { $regex: new RegExp(`^${escapeRegex(name.trim())}$`, 'i') },
      isActive: true,
    });

    if (!branch) {
      // Create new branch with slug
      const slug = name.toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
      branch = new this.branchModel({
        name: name.trim(),
        slug,
        isActive: true,
        isMainBranch: false,
        timezone: 'Africa/Lagos',
        address: {
          street: '',
          city: '',
          state: '',
          country: 'Nigeria',
        },
      });
      await branch.save();
      result.branchesCreated++;
    }

    // Cache for future lookups
    cache.set(cacheKey, branch._id as Types.ObjectId);

    return branch._id as Types.ObjectId;
  }

  /**
   * Helper: Get or create a group (district/unit) by name
   */
  private async getOrCreateGroup(
    name: string,
    type: GroupType,
    branchId: string,
    cache: Map<string, Types.ObjectId>,
    result: BulkImportMasterResultDto,
  ): Promise<Types.ObjectId> {
    // Check cache first
    const cacheKey = name.toLowerCase().trim();
    if (cache.has(cacheKey)) {
      return cache.get(cacheKey)!;
    }

    // Try to find existing group
    let group = await this.groupModel.findOne({
      name: { $regex: new RegExp(`^${escapeRegex(name.trim())}$`, 'i') },
      type,
      branch: new Types.ObjectId(branchId),
      isActive: true,
    });

    if (!group) {
      // Create new group
      group = new this.groupModel({
        name: name.trim(),
        type,
        branch: new Types.ObjectId(branchId),
        isActive: true,
        currentMemberCount: 0,
        members: [],
      });
      await group.save();

      // Update result counters
      if (type === GroupType.DISTRICT) {
        result.districtsCreated++;
      } else if (type === GroupType.UNIT) {
        result.unitsCreated++;
      }
    }

    // Cache for future lookups
    cache.set(cacheKey, group._id as Types.ObjectId);

    return group._id as Types.ObjectId;
  }

  /**
   * Generate a sample CSV template for master import
   */
  generateMasterImportTemplate(): string {
    const headers = [
      'firstName',
      'lastName',
      'email',
      'phone',
      'dateOfBirth',
      'gender',
      'maritalStatus',
      'branchName',
      'districtName',
      'isDistrictPastor',
      'unitName',
      'isUnitHead',
      'isAssistantUnitHead',
      'membershipStatus',
      'street',
      'city',
      'state',
      'occupation',
      'dateJoined',
      'notes',
    ];

    const sampleRows = [
      // District Pastor
      'Pastor,Emmanuel,pastor.emmanuel@church.com,+2348010000001,1980-03-15,male,married,Main Campus,District 1 - Ikeja,true,,,false,PASTOR,,Lagos,Lagos,Minister,2020-01-01,Senior Pastor of District 1',
      // Unit Head
      'David,Ojo,david.ojo@church.com,+2348020000001,1990-05-10,male,single,Main Campus,District 1 - Ikeja,false,Media Unit,true,false,DC,,Lagos,Lagos,Software Engineer,2021-06-15,Leads media team',
      // Assistant Unit Head
      'Sarah,Adeyemi,sarah.adeyemi@church.com,+2348020000002,1992-11-25,female,married,Main Campus,District 2 - Lekki,false,Choir Unit,false,true,DC,,Lagos,Lagos,Music Teacher,2021-03-20,Assistant choir leader',
      // Regular Member
      'John,Okonkwo,john.okonkwo@church.com,+2348030000001,1995-01-15,male,single,Main Campus,District 1 - Ikeja,false,Media Unit,false,false,MEMBER,15 Allen Avenue,Ikeja,Lagos,Accountant,2022-01-01,',
    ];

    return [headers.join(','), ...sampleRows].join('\n');
  }

  async createProfileSubmission(data: any) {
    // Public endpoint: only profile fields are accepted; review state is never client-controlled.
    const allowed = [
      'firstName', 'lastName', 'email', 'phone', 'dateOfBirth', 'gender', 'maritalStatus',
      'occupation', 'profession', 'businessName', 'businessType', 'employer', 'workAddress',
      'school', 'graduated', 'isBusinessPerson', 'isCreative', 'tags', 'businessSocials',
      'interests', 'skills', 'district', 'unit', 'address', 'emergencyContact',
      'weddingAnniversary', 'memberCategory', 'howLongAttending', 'previousChurch',
      'socialMedia', 'memberId',
    ];
    const clean: Record<string, any> = {};
    for (const key of allowed) {
      if (data?.[key] !== undefined) clean[key] = data[key];
    }
    if (clean.memberId && !Types.ObjectId.isValid(String(clean.memberId))) delete clean.memberId;
    const submission = new this.submissionModel(clean);
    return submission.save();
  }

  async getProfileSubmissions(
    status?: string,
    page = 1,
    limit = 20,
  ) {
    const filter: any = {};
    if (status) filter.status = status;

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      this.submissionModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('matchedMember', 'firstName lastName email')
        .populate('processedBy', 'firstName lastName')
        .exec(),
      this.submissionModel.countDocuments(filter),
    ]);

    return { items, total, page, limit };
  }

  async getProfileSubmission(id: string) {
    const sub = await this.submissionModel
      .findById(id)
      .populate('matchedMember', 'firstName lastName email phone')
      .populate('processedBy', 'firstName lastName')
      .exec();
    if (!sub) throw new NotFoundException('Submission not found');
    return sub;
  }

  async bulkApproveSubmissions(ids: string[], adminId: string) {
    let approved = 0;
    let failed = 0;
    for (const id of ids) {
      try {
        await this.approveSubmission(id, adminId);
        approved++;
      } catch {
        failed++;
      }
    }
    return { approved, failed };
  }

  async approveSubmission(submissionId: string, adminId: string) {
    const submission = await this.submissionModel.findById(submissionId);
    if (!submission) throw new NotFoundException('Submission not found');
    if (!submission.memberId) {
      throw new BadRequestException('Submission has no linked member — use match instead');
    }
    return this.matchSubmissionToMember(submissionId, submission.memberId.toString(), adminId);
  }

  async matchSubmissionToMember(submissionId: string, memberId: string, adminId: string) {
    const submission = await this.submissionModel.findById(submissionId);
    if (!submission) throw new NotFoundException('Submission not found');

    const member = await this.memberModel.findById(memberId);
    if (!member) throw new NotFoundException('Member not found');

    const updateFields: Record<string, any> = {};
    const directFields = [
      'email', 'phone', 'dateOfBirth', 'gender', 'maritalStatus',
      'occupation', 'profession', 'businessName', 'businessType',
      'employer', 'workAddress', 'weddingAnniversary',
      'school', 'graduated', 'isBusinessPerson', 'isCreative',
    ];
    if (submission.tags?.length) updateFields.tags = submission.tags;
    if (submission.businessSocials) {
      for (const key of ['instagram', 'facebook', 'twitter', 'website', 'email']) {
        if (submission.businessSocials[key])
          updateFields[`businessSocials.${key}`] = submission.businessSocials[key];
      }
    }
    for (const field of directFields) {
      if (submission[field]) updateFields[field] = submission[field];
    }
    // The submission form is public, and the email is what a member signs in and resets
    // their password with. It is only filled in when the member has no real email yet;
    // changing an existing one is done by staff on the member's record.
    const currentEmail = (member.email || '').toLowerCase();
    const hasRealEmail = !!currentEmail && !currentEmail.endsWith('@placeholder.com');
    if (hasRealEmail) delete updateFields.email;
    if (submission.interests?.length) updateFields.interests = submission.interests;
    if (submission.skills?.length) updateFields.skills = submission.skills;

    if (submission.address) {
      for (const key of ['street', 'city', 'state', 'country', 'lga', 'landmark']) {
        if (submission.address[key]) updateFields[`address.${key}`] = submission.address[key];
      }
    }

    if (submission.socialMedia) {
      for (const key of ['facebook', 'instagram', 'twitter', 'linkedin', 'tiktok']) {
        if (submission.socialMedia[key])
          updateFields[`socialMedia.${key}`] = submission.socialMedia[key];
      }
    }

    if (submission.emergencyContact) {
      for (const key of ['name', 'relationship', 'phone']) {
        if (submission.emergencyContact[key])
          updateFields[`emergencyContact.${key}`] = submission.emergencyContact[key];
      }
    }

    if (Object.keys(updateFields).length > 0) {
      await this.memberModel.findByIdAndUpdate(memberId, { $set: updateFields });
    }

    submission.status = SubmissionStatus.MATCHED;
    submission.matchedMember = new Types.ObjectId(memberId);
    submission.processedBy = new Types.ObjectId(adminId);
    submission.processedAt = new Date();
    await submission.save();

    return { member: { firstName: member.firstName, lastName: member.lastName } };
  }

  async dismissSubmission(submissionId: string, adminId: string) {
    const submission = await this.submissionModel.findById(submissionId);
    if (!submission) throw new NotFoundException('Submission not found');

    submission.status = SubmissionStatus.DISMISSED;
    submission.processedBy = new Types.ObjectId(adminId);
    submission.processedAt = new Date();
    await submission.save();

    return { dismissed: true };
  }

  async getSubmissionStats() {
    const [pending, matched, created, dismissed, total] = await Promise.all([
      this.submissionModel.countDocuments({ status: SubmissionStatus.PENDING }),
      this.submissionModel.countDocuments({ status: SubmissionStatus.MATCHED }),
      this.submissionModel.countDocuments({ status: SubmissionStatus.CREATED }),
      this.submissionModel.countDocuments({ status: SubmissionStatus.DISMISSED }),
      this.submissionModel.countDocuments(),
    ]);
    return { pending, matched, created, dismissed, total };
  }

  async publicSearchMembers(query: string) {
    if (!query || query.length < 4) return [];
    const regex = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    return this.memberModel
      .find({
        isActive: true,
        $or: [
          { firstName: regex },
          { lastName: regex },
        ],
      })
      .select('firstName lastName email phone district')
      .populate('district', 'name')
      .limit(10)
      .lean()
      .exec()
      .then((members) =>
        // Public endpoint: only enough of the contact details to tell namesakes apart.
        members.map((m: any) => ({
          _id: m._id,
          firstName: m.firstName,
          lastName: m.lastName,
          district: m.district,
          email: maskEmail(m.email),
          phone: maskPhone(m.phone),
        })),
      );
  }

  async getPublicMemberProfile(id: string) {
    if (!Types.ObjectId.isValid(id)) return null;
    // Public endpoint: contact details, date of birth, address and employment are never
    // returned here. The member re-enters whatever they want to change.
    return this.memberModel
      .findOne({ _id: id, isActive: true })
      .select(
        'firstName lastName district businessName businessType graduated isBusinessPerson isCreative tags businessSocials',
      )
      .populate('district', 'name')
      .exec();
  }

  async searchMembersForMatch(query: string) {
    if (!query || query.length < 2) return [];
    const regex = new RegExp(escapeRegex(query), 'i');
    return this.memberModel
      .find({
        isActive: true,
        $or: [
          { firstName: regex },
          { lastName: regex },
          { email: regex },
          { phone: regex },
        ],
      })
      .select('firstName lastName email phone branch')
      .populate('branch', 'name')
      .limit(10)
      .exec();
  }
}

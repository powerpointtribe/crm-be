import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema, Types } from 'mongoose';
import { MembershipStatus } from '../../common/enums/member-status.enum';
import { UserRole } from '../../common/enums/user-roles.enums';
import { UnitType } from '../../common/enums/dashboard-modules.enums';
import { AccountType } from '../../common/enums/account-type.enum';
import { attachStatusRoleSync } from './status-role-sync';

export type MemberDocument = Member & Document & { _id: Types.ObjectId };

@Schema({
  timestamps: true,
  versionKey: false,
})
export class Member {
  // BASIC INFORMATION
  @Prop({ required: true, trim: true })
  firstName: string;

  @Prop({ required: true, trim: true })
  lastName: string;

  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email: string;

  @Prop({ required: true, select: false })
  password: string;

  @Prop({ trim: true })
  phone: string;

  @Prop({ type: Date })
  dateOfBirth: Date;

  @Prop({
    type: String,
    enum: ['male', 'female'],
  })
  gender: string;

  @Prop({
    type: String,
    enum: ['single', 'married', 'divorced', 'widowed'],
    default: 'single',
  })
  maritalStatus: string;

  // AUTHENTICATION FIELDS (moved from User schema)

  @Prop({ default: true })
  isActive: boolean;

  @Prop({
    type: String,
    enum: Object.values(AccountType),
    default: AccountType.MEMBER,
  })
  accountType: AccountType;

  @Prop({ type: Date })
  lastLogin?: Date;

  @Prop({ type: String })
  lastVisitedRoute?: string;

  // PASSWORD RESET FIELDS
  @Prop({ type: String })
  resetPasswordOtp?: string;

  @Prop({ type: Date })
  resetPasswordOtpExpires?: Date;

  @Prop({ type: Boolean, default: false })
  mustChangePassword: boolean;

  // CHURCH MEMBERSHIP STATUS (hierarchical status: MEMBER, DC, LXL, DIRECTOR, PASTOR, SENIOR_PASTOR)
  // This is different from EngagementStatus used in First Timers module
  @Prop({
    type: String,
    enum: Object.values(MembershipStatus),
    default: MembershipStatus.MEMBER,
    required: true,
  })
  membershipStatus: MembershipStatus;

  @Prop({
    type: [String],
    enum: Object.values(UserRole),
    default: [UserRole.MEMBER],
  })
  systemRoles: UserRole[];

  // ROLE-BASED ACCESS CONTROL
  // Primary role assignment
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Role', required: false, default: null })
  role: Types.ObjectId | null;

  // Additional roles — permissions are merged with primary role
  @Prop({ type: [{ type: MongooseSchema.Types.ObjectId, ref: 'Role' }], default: [] })
  additionalRoles: Types.ObjectId[];

  // Scoped event access — when non-empty, limits events:view to only these events
  @Prop({ type: [{ type: MongooseSchema.Types.ObjectId, ref: 'Event' }], default: [] })
  scopedEventIds!: Types.ObjectId[];

  // Scoped store product access — when non-empty, limits store:view-products to only these products
  @Prop({ type: [{ type: MongooseSchema.Types.ObjectId, ref: 'Product' }], default: [] })
  scopedProductIds!: Types.ObjectId[];

  // ADDRESS INFORMATION
  @Prop({
    type: {
      street: { type: String, default: '' },
      city: { type: String, default: '' },
      state: { type: String, required: true, default: 'Lagos' },
      zipCode: String,
      country: { type: String, default: 'Nigeria' },
      lga: String,
      landmark: String,
    },
    default: {
      street: '',
      city: '',
      state: 'Lagos',
      country: 'Nigeria',
    },
  })
  address: {
    street: string;
    city: string;
    state: string;
    zipCode?: string;
    country: string;
    lga?: string;
    landmark?: string;
  };

  // CHURCH DATES
  @Prop({ type: Date, default: Date.now })
  dateJoined: Date;

  @Prop({ type: Date })
  baptismDate?: Date;

  @Prop({ type: Date })
  confirmationDate?: Date;

  // CHURCH STRUCTURE - Branch, District and Unit Assignments
  // Branch assignment is required for all members
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Branch',
    required: true,
  })
  branch: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Group',
  })
  district?: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Group',
  })
  unit?: Types.ObjectId;

  // For Assistant Pastors: districts they are assigned to manage within their branch
  @Prop({
    type: [{ type: MongooseSchema.Types.ObjectId, ref: 'Group' }],
    default: [],
  })
  assignedDistricts: Types.ObjectId[];

  // Unit type for access control (GIA, DISTRICT, MINISTRY_UNIT, LEADERSHIP_UNIT)
  @Prop({
    type: String,
    enum: Object.values(UnitType),
  })
  unitType?: UnitType;

  // Additional group memberships (fellowships, ministries, committees)
  @Prop([{ type: MongooseSchema.Types.ObjectId, ref: 'Group' }])
  additionalGroups: Types.ObjectId[];

  // MINISTRY INVOLVEMENT
  @Prop([String])
  ministries: string[];

  @Prop([String])
  skills: string[];

  @Prop({ trim: true })
  occupation?: string;

  @Prop({ trim: true })
  profession?: string;

  @Prop({ trim: true })
  employer?: string;

  @Prop({ trim: true })
  businessName?: string;

  @Prop({ trim: true })
  businessType?: string;

  @Prop({ trim: true })
  workAddress?: string;

  @Prop({ trim: true })
  school?: string;

  @Prop({ type: Boolean })
  graduated?: boolean;

  @Prop({ type: Boolean })
  isBusinessPerson?: boolean;

  @Prop({ type: Boolean })
  isCreative?: boolean;

  @Prop({ type: [String], default: [] })
  tags?: string[];

  @Prop({
    type: {
      instagram: String,
      facebook: String,
      twitter: String,
      website: String,
      email: String,
    },
  })
  businessSocials?: {
    instagram?: string;
    facebook?: string;
    twitter?: string;
    website?: string;
    email?: string;
  };

  @Prop({ type: Date })
  weddingAnniversary?: Date;

  @Prop([String])
  interests!: string[];

  @Prop({ trim: true })
  memberCategory?: string;

  @Prop({ trim: true })
  howLongAttending?: string;

  @Prop({ trim: true })
  previousChurch?: string;

  @Prop({
    type: {
      facebook: String,
      instagram: String,
      twitter: String,
      linkedin: String,
      tiktok: String,
    },
  })
  socialMedia?: {
    facebook?: string;
    instagram?: string;
    twitter?: string;
    linkedin?: string;
    tiktok?: string;
  };

  // FAMILY RELATIONSHIPS
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  spouse?: Types.ObjectId;

  @Prop([{ type: MongooseSchema.Types.ObjectId, ref: 'Member' }])
  children: Types.ObjectId[];

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  parent?: Types.ObjectId;

  // EMERGENCY CONTACT
  @Prop({
    type: {
      name: String,
      relationship: String,
      phone: String,
      email: String,
    },
  })
  emergencyContact?: {
    name: string;
    relationship: string;
    phone: string;
    email?: string;
  };

  // SPIRITUAL JOURNEY TRACKING
  @Prop({
    type: {
      foundationClass: {
        completed: { type: Boolean, default: false },
        completionDate: Date,
      },
      baptismClass: {
        completed: { type: Boolean, default: false },
        completionDate: Date,
      },
      membershipClass: {
        completed: { type: Boolean, default: false },
        completionDate: Date,
      },
      leadershipClass: {
        completed: { type: Boolean, default: false },
        completionDate: Date,
      },
    },
    default: {
      foundationClass: { completed: false },
      baptismClass: { completed: false },
      membershipClass: { completed: false },
      leadershipClass: { completed: false },
    },
  })
  spiritualJourney: {
    foundationClass: { completed: boolean; completionDate?: Date };
    baptismClass: { completed: boolean; completionDate?: Date };
    membershipClass: { completed: boolean; completionDate?: Date };
    leadershipClass: { completed: boolean; completionDate?: Date };
  };

  @Prop({ trim: true })
  profilePicture?: string;

  @Prop({ trim: true })
  notes?: string;

  // EXIT TRACKING
  @Prop({
    type: String,
    enum: [
      'personal',
      'relocation',
      'dissatisfaction',
      'church_discipline',
      'health',
      'family',
      'unknown',
      'other',
    ],
  })
  exitReason?: string;

  @Prop({ type: Date })
  exitDate?: Date;

  @Prop({
    type: String,
    enum: Object.values(MembershipStatus),
  })
  previousStatus?: MembershipStatus;

  // ENGAGEMENT TRACKING
  @Prop({
    type: {
      lastAttendance: Date,
      attendanceCount: { type: Number, default: 0 },
      engagementScore: { type: Number, default: 0 },
    },
    default: {
      attendanceCount: 0,
      engagementScore: 0,
    },
  })
  engagement: {
    lastAttendance?: Date;
    attendanceCount: number;
    engagementScore: number;
  };

  // USER PREFERENCES
  @Prop({
    type: {
      theme: { type: String, enum: ['light', 'dark', 'system'], default: 'system' },
      language: { type: String, default: 'en' },
      notifications: {
        email: { type: Boolean, default: true },
        sms: { type: Boolean, default: false },
        push: { type: Boolean, default: true },
        followUpReminders: { type: Boolean, default: true },
        weeklyReports: { type: Boolean, default: false },
      },
      display: {
        compactMode: { type: Boolean, default: false },
        showWelcomeMessage: { type: Boolean, default: true },
      },
    },
    default: {
      theme: 'system',
      language: 'en',
      notifications: {
        email: true,
        sms: false,
        push: true,
        followUpReminders: true,
        weeklyReports: false,
      },
      display: {
        compactMode: false,
        showWelcomeMessage: true,
      },
    },
  })
  preferences: {
    theme: 'light' | 'dark' | 'system';
    language: string;
    notifications: {
      email: boolean;
      sms: boolean;
      push: boolean;
      followUpReminders: boolean;
      weeklyReports: boolean;
    };
    display: {
      compactMode: boolean;
      showWelcomeMessage: boolean;
    };
  };

  @Prop({ type: Date })
  createdAt: Date;

  @Prop({ type: Date })
  updatedAt: Date;
}

export const MemberSchema = SchemaFactory.createForClass(Member);

// Roles follow status on every write (see status-role-sync.ts)
attachStatusRoleSync(MemberSchema);

// Add virtual methods for access control
MemberSchema.methods.canAccessModule = function (module: string): boolean {
  // This will be implemented in the service layer using the access control logic
  return true; // Placeholder
};

MemberSchema.methods.hasPermission = function (permission: string): boolean {
  // Check system roles, leadership roles, unit type, etc.
  return true; // Placeholder
};

MemberSchema.methods.getAccessibleModules = function (): string[] {
  // Return array of accessible modules based on roles and assignments
  return []; // Placeholder
};

// Add indexes for better performance
MemberSchema.index({ phone: 1 });
MemberSchema.index({ systemRoles: 1 });
MemberSchema.index({ role: 1 });
MemberSchema.index({ membershipStatus: 1 });
MemberSchema.index({ dateJoined: -1 });
MemberSchema.index({ firstName: 1, lastName: 1 });
MemberSchema.index({ branch: 1 }); // Branch index for RBAC filtering
MemberSchema.index({ branch: 1, district: 1 });
MemberSchema.index({ branch: 1, unit: 1 });
MemberSchema.index({ branch: 1, membershipStatus: 1 });
MemberSchema.index({ district: 1 });
MemberSchema.index({ unit: 1 });
MemberSchema.index({ unitType: 1 });
MemberSchema.index({ assignedDistricts: 1 }); // For assistant pastor district assignments
MemberSchema.index({ lastLogin: -1 });
MemberSchema.index({ isActive: 1 });
MemberSchema.index({ accountType: 1 });
MemberSchema.index({ exitDate: -1 });
MemberSchema.index({ exitReason: 1 });

// GIS funnel indexes
MemberSchema.index({ isActive: 1, membershipStatus: 1, branch: 1 }); // activeFilter base
MemberSchema.index({ isActive: 1, membershipStatus: 1, district: 1 }); // Belong stage
MemberSchema.index({ isActive: 1, membershipStatus: 1, unit: 1 }); // Serve stage
MemberSchema.index({ isActive: 1, membershipStatus: 1, 'spiritualJourney.foundationClass.completed': 1 }); // Grow stage
MemberSchema.index({ isActive: 1, membershipStatus: 1, dateJoined: -1 }); // New members in period
MemberSchema.index({ membershipStatus: 1, exitDate: -1 }); // Attrition query
MemberSchema.index({ createdAt: -1 }); // Dashboard recent-activity date range queries
MemberSchema.index({ branch: 1, createdAt: -1 }); // Branch-scoped dashboard queries

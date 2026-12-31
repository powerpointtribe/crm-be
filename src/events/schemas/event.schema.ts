import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';

export type EventDocument = Event & Document & { _id: Types.ObjectId };

// Event types
export enum EventType {
  CONFERENCE = 'conference',
  WORKSHOP = 'workshop',
  SEMINAR = 'seminar',
  RETREAT = 'retreat',
  SERVICE = 'service',
  OUTREACH = 'outreach',
  MEETING = 'meeting',
  CELEBRATION = 'celebration',
  TRAINING = 'training',
  OTHER = 'other',
}

// How an event is presented on the public website
export enum WebsiteEventKind {
  ONE_OFF = 'one_off',
  WEEKLY_SERVICE = 'weekly_service',
  YEARLY_GATHERING = 'yearly_gathering',
}

export interface EventWebsite {
  showOnWebsite: boolean;
  kind: WebsiteEventKind;
  typeLabel?: string;
  featured: boolean;
  link?: string;
}

// Event status
export enum EventStatus {
  DRAFT = 'draft',
  PUBLISHED = 'published',
  CANCELLED = 'cancelled',
  COMPLETED = 'completed',
}

// Location type definition
export interface EventLocation {
  name: string;
  address?: string;
  city?: string;
  state?: string;
  isVirtual: boolean;
  virtualLink?: string;
}

// Validation rules for custom fields
export interface FieldValidation {
  minLength?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  pattern?: string;
  patternMessage?: string;
}

// Conditional logic rule
export interface ConditionalRule {
  fieldId: string;
  operator: 'equals' | 'not_equals' | 'contains' | 'not_contains' | 'greater_than' | 'less_than' | 'is_empty' | 'is_not_empty';
  value?: string;
}

// Conditional logic configuration
export interface ConditionalLogic {
  enabled: boolean;
  action: 'show' | 'hide';
  rules: ConditionalRule[];
  logicType: 'all' | 'any';
}

// Custom field type definition (enhanced)
export interface CustomField {
  id: string;
  label: string;
  type: 'text' | 'textarea' | 'select' | 'checkbox' | 'radio' | 'email' | 'phone' | 'number' | 'date' | 'time' | 'rating' | 'multi-checkbox';
  required: boolean;
  options?: string[];
  placeholder?: string;
  helpText?: string;
  description?: string;
  sectionId?: string;
  order: number;
  validation?: FieldValidation;
  conditionalLogic?: ConditionalLogic;
}

// Form section for multi-section forms
export interface FormSection {
  id: string;
  title: string;
  description?: string;
  order: number;
  collapsible?: boolean;
  defaultExpanded?: boolean;
}

// Form header configuration
export interface FormHeader {
  title?: string;
  description?: string;
  logoUrl?: string;
}

// Success message configuration
export interface SuccessMessage {
  title?: string;
  message?: string;
  showCheckInQR?: boolean;
}

// Terms and conditions configuration
export interface TermsAndConditions {
  enabled: boolean;
  text?: string;
  linkUrl?: string;
}

// Registration settings type definition (enhanced)
export interface RegistrationSettings {
  isOpen: boolean;
  maxAttendees?: number;
  deadline?: Date;
  requireApproval: boolean;
  allowWaitlist: boolean;
  customFields: CustomField[];
  formLayout?: 'single-page' | 'multi-section';
  formSections?: FormSection[];
  qrCodeEnabled?: boolean;
  formHeader?: FormHeader;
  successMessage?: SuccessMessage;
  termsAndConditions?: TermsAndConditions;
  formStatus?: 'draft' | 'live';
  integrationMode?: 'embedded' | 'api';
  apiKey?: string;
  confirmationTemplateId?: Types.ObjectId;
  // Per-event email sender. When set, registration/reminder emails for this
  // event are sent "From" this address/name instead of the platform default.
  // NOTE: the domain must be a verified sending domain on the configured email
  // provider (e.g. ZeptoMail), otherwise the send will be rejected.
  senderEmail?: string;
  senderName?: string;
  // Base URL where the per-registrant application form is hosted. The welcome
  // email builds the applicant's link as `{applicationBaseUrl}/apply/{token}`.
  // Falls back to the platform FRONTEND_URL when not set.
  applicationBaseUrl?: string;
}

// Committee member type definition
export interface CommitteeMember {
  member: Types.ObjectId;
  role: string;
  assignedAt: Date;
}

// Training configuration for training-type events
export interface TrainingConfig {
  hasMultipleSessions: boolean;
  totalSessions: number;
  requireAllSessions: boolean;
  minimumAttendancePercentage: number;
  hasCertification: boolean;
  certificateTemplate?: string;
  passingScore?: number;
  allowRetakes: boolean;
  maxRetakes?: number;
}

// Completion requirement type
export interface CompletionRequirement {
  type: 'attendance' | 'assessment' | 'assignment' | 'participation';
  description: string;
  isRequired: boolean;
  weight: number; // percentage weight for overall completion
}

@Schema({
  timestamps: true,
  versionKey: false,
})
export class Event {
  // Basic Information
  @Prop({ required: true, trim: true })
  title: string;

  @Prop({ trim: true })
  description?: string;

  @Prop({
    type: String,
    enum: Object.values(EventType),
    default: EventType.OTHER,
  })
  type: EventType;

  @Prop({
    type: String,
    enum: Object.values(EventStatus),
    default: EventStatus.DRAFT,
  })
  status: EventStatus;

  // Date and Time
  @Prop({ type: Date, required: true })
  startDate: Date;

  @Prop({ type: Date, required: true })
  endDate: Date;

  @Prop({ type: String })
  startTime?: string;

  @Prop({ type: String })
  endTime?: string;

  // Location
  @Prop({
    type: {
      name: { type: String, default: '' },
      address: { type: String, default: '' },
      city: { type: String, default: '' },
      state: { type: String, default: '' },
      isVirtual: { type: Boolean, default: false },
      virtualLink: { type: String },
    },
    default: {
      name: '',
      address: '',
      city: '',
      state: '',
      isVirtual: false,
    },
  })
  location: EventLocation;

  // Registration Settings
  @Prop({
    type: {
      isOpen: { type: Boolean, default: true },
      maxAttendees: { type: Number },
      deadline: { type: Date },
      requireApproval: { type: Boolean, default: false },
      allowWaitlist: { type: Boolean, default: true },
      customFields: [
        {
          id: { type: String },
          label: { type: String },
          type: {
            type: String,
            enum: ['text', 'textarea', 'select', 'checkbox', 'radio', 'email', 'phone', 'number', 'date', 'time', 'rating', 'multi-checkbox'],
          },
          required: { type: Boolean, default: false },
          options: [{ type: String }],
          placeholder: { type: String },
          helpText: { type: String },
          description: { type: String },
          sectionId: { type: String },
          order: { type: Number, default: 0 },
          validation: {
            minLength: { type: Number },
            maxLength: { type: Number },
            min: { type: Number },
            max: { type: Number },
            pattern: { type: String },
            patternMessage: { type: String },
          },
          conditionalLogic: {
            enabled: { type: Boolean, default: false },
            action: { type: String, enum: ['show', 'hide'], default: 'show' },
            rules: [
              {
                fieldId: { type: String },
                operator: {
                  type: String,
                  enum: ['equals', 'not_equals', 'contains', 'not_contains', 'greater_than', 'less_than', 'is_empty', 'is_not_empty'],
                },
                value: { type: String },
              },
            ],
            logicType: { type: String, enum: ['all', 'any'], default: 'all' },
          },
        },
      ],
      formLayout: { type: String, enum: ['single-page', 'multi-section'], default: 'single-page' },
      formSections: [
        {
          id: { type: String },
          title: { type: String },
          description: { type: String },
          order: { type: Number, default: 0 },
          collapsible: { type: Boolean, default: false },
          defaultExpanded: { type: Boolean, default: true },
        },
      ],
      qrCodeEnabled: { type: Boolean, default: false },
      formHeader: {
        title: { type: String },
        description: { type: String },
        logoUrl: { type: String },
      },
      successMessage: {
        title: { type: String },
        message: { type: String },
        showCheckInQR: { type: Boolean, default: true },
      },
      termsAndConditions: {
        enabled: { type: Boolean, default: false },
        text: { type: String },
        linkUrl: { type: String },
      },
      formStatus: { type: String, enum: ['draft', 'live'], default: 'draft' },
      integrationMode: {
        type: String,
        enum: ['embedded', 'api'],
        default: 'embedded',
      },
      apiKey: { type: String },
      confirmationTemplateId: { type: MongooseSchema.Types.ObjectId, ref: 'EmailTemplate' },
      senderEmail: { type: String },
      senderName: { type: String },
      applicationBaseUrl: { type: String },
    },
    default: {
      isOpen: true,
      requireApproval: false,
      allowWaitlist: true,
      customFields: [],
      formLayout: 'single-page',
      formSections: [],
      qrCodeEnabled: false,
      formStatus: 'draft',
      integrationMode: 'embedded',
    },
  })
  registrationSettings: RegistrationSettings;

  // Registration Slug for Public URL
  @Prop({ unique: true, sparse: true, trim: true, lowercase: true })
  registrationSlug?: string;

  @Prop({ type: String, trim: true, uppercase: true, default: 'LBS' })
  checkInCodePrefix?: string;

  // Committee Members
  @Prop({
    type: [
      {
        member: { type: MongooseSchema.Types.ObjectId, ref: 'Member' },
        role: { type: String },
        assignedAt: { type: Date, default: Date.now },
      },
    ],
    default: [],
  })
  committee: CommitteeMember[];

  // Organizer and Branch
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  organizer?: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', required: false })
  branch: Types.ObjectId;

  // Global Event Flag (available to all branches)
  @Prop({ type: Boolean, default: false })
  isGlobal: boolean;

  // Additional Details
  @Prop({ trim: true })
  bannerImage?: string;

  @Prop({ trim: true, lowercase: true })
  contactEmail?: string;

  @Prop({ trim: true })
  contactPhone?: string;

  @Prop({ trim: true })
  websiteUrl?: string;

  @Prop([{ type: String }])
  tags: string[];

  // Denormalized Counts
  @Prop({ type: Number, default: 0 })
  registrationCount: number;

  @Prop({ type: Number, default: 0 })
  confirmedCount: number;

  @Prop({ type: Number, default: 0 })
  attendedCount: number;

  // Training-specific Configuration (for training events)
  @Prop({
    type: {
      hasMultipleSessions: { type: Boolean, default: false },
      totalSessions: { type: Number, default: 1 },
      requireAllSessions: { type: Boolean, default: false },
      minimumAttendancePercentage: { type: Number, default: 80 },
      hasCertification: { type: Boolean, default: false },
      certificateTemplate: { type: String },
      passingScore: { type: Number },
      allowRetakes: { type: Boolean, default: true },
      maxRetakes: { type: Number, default: 3 },
    },
    default: {
      hasMultipleSessions: false,
      totalSessions: 1,
      requireAllSessions: false,
      minimumAttendancePercentage: 80,
      hasCertification: false,
      allowRetakes: true,
      maxRetakes: 3,
    },
  })
  trainingConfig?: TrainingConfig;

  // Completion Requirements
  @Prop({
    type: [
      {
        type: {
          type: String,
          enum: ['attendance', 'assessment', 'assignment', 'participation'],
        },
        description: { type: String },
        isRequired: { type: Boolean, default: true },
        weight: { type: Number, default: 100 },
      },
    ],
    default: [],
  })
  completionRequirements: CompletionRequirement[];

  // Session tracking counts (for multi-session events)
  @Prop({ type: Number, default: 0 })
  sessionCount: number;

  @Prop({ type: Number, default: 0 })
  completedSessionCount: number;

  // Completion tracking
  @Prop({ type: Number, default: 0 })
  completedCount: number; // Number of attendees who completed all requirements

  @Prop({ type: Number, default: 0 })
  certifiedCount: number; // Number of attendees who received certification

  // Testimony Form
  @Prop({ type: Boolean, default: false })
  testimonyFormEnabled!: boolean;

  @Prop({ type: Number, default: 0 })
  testimonyCount!: number;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'FormTemplate' })
  testimonyFormId?: Types.ObjectId;

  // Feedback Form
  @Prop({ type: Boolean, default: false })
  feedbackFormEnabled!: boolean;

  @Prop({ type: Number, default: 0 })
  feedbackCount!: number;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'FormTemplate' })
  feedbackFormId?: Types.ObjectId;

  // Timestamps
  @Prop({ type: Date })
  createdAt: Date;

  @Prop({ type: Date })
  updatedAt: Date;

  // Public website (/events). Off by default: an event appears on the website
  // only when staff switch showOnWebsite on (and it is published + upcoming).
  @Prop({
    type: {
      showOnWebsite: { type: Boolean, default: false },
      kind: {
        type: String,
        enum: Object.values(WebsiteEventKind),
        default: WebsiteEventKind.ONE_OFF,
      },
      typeLabel: { type: String, trim: true },
      featured: { type: Boolean, default: false },
      link: { type: String, trim: true },
    },
    default: {
      showOnWebsite: false,
      kind: WebsiteEventKind.ONE_OFF,
      featured: false,
    },
  })
  website?: EventWebsite;
}

export const EventSchema = SchemaFactory.createForClass(Event);

// Add indexes for better performance
EventSchema.index({ title: 'text', description: 'text' });
EventSchema.index({ branch: 1 });
EventSchema.index({ status: 1 });
EventSchema.index({ type: 1 });
EventSchema.index({ startDate: 1 });
EventSchema.index({ endDate: 1 });
EventSchema.index({ organizer: 1 });
EventSchema.index({ 'committee.member': 1 });
EventSchema.index({ branch: 1, status: 1, startDate: -1 });
EventSchema.index({ tags: 1 });
EventSchema.index({ status: 1, 'website.showOnWebsite': 1, startDate: 1 });

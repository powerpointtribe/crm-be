import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';
import {
  WorkersTrainingStatus,
  TrainingOutcome,
} from '../../common/enums/workers-training.enum';

export type WorkerTraineeDocument = WorkerTrainee &
  Document & { _id: Types.ObjectId };

@Schema({
  timestamps: true,
  versionKey: false,
  collection: 'worker_trainees',
})
export class WorkerTrainee {
  /** The cohort's campus, copied here so campus reports need no join. */
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', index: true })
  branch?: Types.ObjectId;

  /**
   * Required for staff enrolments. A public-form enrolment has no member yet:
   * it carries `applicant` instead, and staff link a member later.
   */
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Member',
    required(this: WorkerTrainee) {
      return !this.applicant;
    },
  })
  member?: Types.ObjectId;

  /** Contact details from the public enrolment form (no member account). */
  @Prop({
    type: {
      firstName: { type: String, required: true, trim: true },
      lastName: { type: String, required: true, trim: true },
      email: { type: String, required: true, trim: true, lowercase: true },
      phone: { type: String, required: true, trim: true },
    },
    _id: false,
  })
  applicant?: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
  };

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Cohort', required: true })
  cohort: Types.ObjectId;

  @Prop({
    type: String,
    enum: Object.values(WorkersTrainingStatus),
    default: WorkersTrainingStatus.REGISTERED,
  })
  status: WorkersTrainingStatus;

  @Prop({ type: Date, default: Date.now })
  enrollmentDate: Date;

  @Prop({ type: Date })
  completionDate?: Date;

  @Prop({ type: Date })
  dropoutDate?: Date;

  @Prop({ trim: true, maxlength: 500 })
  dropoutReason?: string;

  /** Ids of the cohort's classes this person was present at. */
  @Prop({ type: [{ type: MongooseSchema.Types.ObjectId }], default: [] })
  sessionsAttended: Types.ObjectId[];

  @Prop({ type: String, enum: Object.values(TrainingOutcome) })
  outcome?: TrainingOutcome;

  /** The unit this person was placed in after the training. */
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Group' })
  assignedUnit?: Types.ObjectId;

  @Prop({ type: Date })
  placementDate?: Date;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  placementApprovedBy?: Types.ObjectId;

  @Prop({ trim: true, maxlength: 2000 })
  notes?: string;

  // From the public form.
  @Prop({ trim: true })
  emergencyContact?: string;

  @Prop({ trim: true })
  emergencyPhone?: string;

  @Prop({ trim: true })
  medicalNotes?: string;

  @Prop({ trim: true })
  dietaryRestrictions?: string;

  @Prop({ type: Boolean, default: false })
  hasTransportation: boolean;

  @Prop({ type: Boolean, default: false })
  needsAccommodation: boolean;

  @Prop({ trim: true })
  accommodationDetails?: string;

  /** The staff member who enrolled them. Public-form enrolments have none. */
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Member',
    required(this: WorkerTrainee) {
      return !this.applicant;
    },
  })
  enrolledBy?: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  updatedBy?: Types.ObjectId;

  createdAt: Date;
  updatedAt: Date;
}

export const WorkerTraineeSchema = SchemaFactory.createForClass(WorkerTrainee);

// One enrolment per member per cohort. Partial, so public-form enrolments
// (no member) don't collide with each other on `member: null`.
WorkerTraineeSchema.index(
  { member: 1, cohort: 1 },
  { unique: true, partialFilterExpression: { member: { $type: 'objectId' } } },
);
// One public-form enrolment per email per cohort.
WorkerTraineeSchema.index(
  { cohort: 1, 'applicant.email': 1 },
  {
    unique: true,
    partialFilterExpression: { 'applicant.email': { $type: 'string' } },
  },
);
WorkerTraineeSchema.index({ member: 1, status: 1 });
WorkerTraineeSchema.index({ cohort: 1, status: 1 });
WorkerTraineeSchema.index({ branch: 1, status: 1, enrollmentDate: -1 });

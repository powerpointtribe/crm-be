import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';
import {
  CohortType,
  CohortStatus,
} from '../../common/enums/workers-training.enum';

export type CohortDocument = Cohort & Document & { _id: Types.ObjectId };

/** One class meeting of a cohort. The register is kept on the trainees. */
export class CohortSession {
  _id: Types.ObjectId;
  title: string;
  date: Date;
  /** Set once the register for this class has been saved. */
  markedAt?: Date;
  markedBy?: Types.ObjectId;
  presentCount?: number;
}

@Schema({
  timestamps: true,
  versionKey: false,
  collection: 'cohorts',
})
export class Cohort {
  /** The campus that runs this cohort. */
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', index: true })
  branch?: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 120 })
  name: string;

  /** Short reference, e.g. DC-2607-K3F9. Made by the system when not given. */
  @Prop({ required: true, trim: true, uppercase: true, maxlength: 40 })
  code: string;

  @Prop({ type: String, enum: Object.values(CohortType), required: true })
  type: CohortType;

  @Prop({ trim: true, maxlength: 2000 })
  description?: string;

  @Prop({
    type: String,
    enum: Object.values(CohortStatus),
    default: CohortStatus.PLANNING,
  })
  status: CohortStatus;

  @Prop({ type: Date, required: true })
  startDate: Date;

  @Prop({ type: Date, required: true })
  endDate: Date;

  @Prop({ type: Date })
  registrationStartDate?: Date;

  @Prop({ type: Date })
  registrationEndDate?: Date;

  /** 0 means no limit. */
  @Prop({ type: Number, default: 0, min: 0 })
  maxParticipants: number;

  /** People enrolled right now. Only ever changed with $inc. */
  @Prop({ type: Number, default: 0, min: 0 })
  currentParticipants: number;

  /** Share of marked classes a trainee must attend to complete, in percent. */
  @Prop({ type: Number, default: 75, min: 0, max: 100 })
  minimumAttendance: number;

  @Prop({ type: [{ type: MongooseSchema.Types.ObjectId, ref: 'Member' }], default: [] })
  facilitators: Types.ObjectId[];

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  coordinator?: Types.ObjectId;

  @Prop({ trim: true, maxlength: 200 })
  venue?: string;

  /** Free text, e.g. "Saturdays". */
  @Prop({ trim: true, maxlength: 100 })
  meetingDays?: string;

  /** Free text, e.g. "10:00 AM". */
  @Prop({ trim: true, maxlength: 50 })
  meetingTime?: string;

  /** What a trainee pays, in naira. 0 means free. */
  @Prop({ type: Number, default: 0, min: 0 })
  cost: number;

  @Prop({ type: String, default: 'NGN' })
  currency: string;

  @Prop({
    type: [
      {
        title: { type: String, required: true, trim: true, maxlength: 120 },
        date: { type: Date, required: true },
        markedAt: { type: Date },
        markedBy: { type: MongooseSchema.Types.ObjectId, ref: 'Member' },
        presentCount: { type: Number },
      },
    ],
    default: [],
  })
  sessions: CohortSession[];

  /** False once a cohort with history has been removed from the lists. */
  @Prop({ type: Boolean, default: true })
  isActive: boolean;

  @Prop({ trim: true, maxlength: 2000 })
  notes?: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member', required: true })
  createdBy: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  updatedBy?: Types.ObjectId;

  createdAt: Date;
  updatedAt: Date;
}

export const CohortSchema = SchemaFactory.createForClass(Cohort);

CohortSchema.index({ code: 1 }, { unique: true });
CohortSchema.index({ branch: 1, isActive: 1, startDate: -1 });
CohortSchema.index({ status: 1, startDate: 1 });

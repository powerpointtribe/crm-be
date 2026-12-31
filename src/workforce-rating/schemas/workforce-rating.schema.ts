import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema, Types } from 'mongoose';

export type WorkforceRatingDocument = WorkforceRating & Document;

@Schema({ timestamps: true, versionKey: false })
export class WorkforceRating {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member', required: true, index: true })
  member: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member', required: true, index: true })
  ratedBy: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Group', required: true, index: true })
  group: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', required: true, index: true })
  branch: Types.ObjectId;

  @Prop({ required: true, min: 1, max: 12 })
  month: number;

  @Prop({ required: true })
  year: number;

  @Prop({ required: true, min: 1, max: 5 })
  commitment: number;

  @Prop({ required: true, min: 1, max: 5 })
  character: number;

  @Prop({ required: true, min: 1, max: 5 })
  competence: number;

  @Prop({ required: true, min: 1, max: 5 })
  overallRating: number;

  @Prop({ trim: true })
  commitmentNote?: string;

  @Prop({ trim: true })
  characterNote?: string;

  @Prop({ trim: true })
  competenceNote?: string;

  @Prop({ trim: true })
  notes?: string;

  createdAt: Date;
  updatedAt: Date;
}

export const WorkforceRatingSchema =
  SchemaFactory.createForClass(WorkforceRating);

WorkforceRatingSchema.index(
  { member: 1, group: 1, month: 1, year: 1 },
  { unique: true },
);
WorkforceRatingSchema.index({ group: 1, month: 1, year: 1 });

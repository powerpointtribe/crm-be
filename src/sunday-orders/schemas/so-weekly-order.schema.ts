import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type SoWeeklyOrderDocument = SoWeeklyOrder & Document & { _id: Types.ObjectId };

@Schema({ timestamps: true, versionKey: false, collection: 'so_weekly_orders' })
export class SoWeeklyOrder {
  @Prop({ type: Types.ObjectId, ref: 'Branch', required: true, index: true })
  branch: Types.ObjectId;

  @Prop({ type: Date, required: true })
  date: Date;

  @Prop({ type: String })
  notes?: string;

  @Prop({ type: Number, default: 0, min: 0 })
  cashReceived: number;

  @Prop({ type: Number, default: 0, min: 0 })
  transferReceived: number;

  @Prop({ type: Types.ObjectId, ref: 'Member', required: true })
  createdBy: Types.ObjectId;
}

export const SoWeeklyOrderSchema = SchemaFactory.createForClass(SoWeeklyOrder);

SoWeeklyOrderSchema.index({ branch: 1, date: -1 });
SoWeeklyOrderSchema.index({ branch: 1, date: 1 }, { unique: true });

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';

export type GcWeeklyOrderDocument = GcWeeklyOrder & Document & { _id: Types.ObjectId };

@Schema({ timestamps: true, versionKey: false, collection: 'gc_weekly_orders' })
export class GcWeeklyOrder {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', required: true, index: true })
  branch: Types.ObjectId;

  @Prop({ type: Date, required: true })
  date: Date;

  @Prop({ type: String })
  notes?: string;

  @Prop({ type: Number, default: 0, min: 0 })
  cashReceived: number;

  @Prop({ type: Number, default: 0, min: 0 })
  transferReceived: number;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member', required: true })
  createdBy: Types.ObjectId;
}

export const GcWeeklyOrderSchema = SchemaFactory.createForClass(GcWeeklyOrder);

GcWeeklyOrderSchema.index({ branch: 1, date: -1 });
GcWeeklyOrderSchema.index({ branch: 1, date: 1 }, { unique: true });

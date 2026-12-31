import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';

export type GcGiveawayDocument = GcGiveaway & Document & { _id: Types.ObjectId };

@Schema({ timestamps: true, versionKey: false, collection: 'gc_giveaways' })
export class GcGiveaway {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', required: true, index: true })
  branch: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'GcWeeklyOrder', required: true, index: true })
  weeklyOrder: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'GcProduct', required: true })
  product: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 1 })
  quantity: number;

  @Prop({ required: true, trim: true })
  recipient: string;

  @Prop({ type: Number, required: true, min: 0 })
  costPrice: number;

  @Prop({ type: Date, required: true })
  dateGiven: Date;

  @Prop({ type: String })
  notes?: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member', required: true })
  createdBy: Types.ObjectId;
}

export const GcGiveawaySchema = SchemaFactory.createForClass(GcGiveaway);

GcGiveawaySchema.virtual('totalCost').get(function () {
  return this.quantity * this.costPrice;
});

GcGiveawaySchema.index({ weeklyOrder: 1 });
GcGiveawaySchema.index({ branch: 1 });

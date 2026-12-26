import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type SoGiveawayDocument = SoGiveaway & Document & { _id: Types.ObjectId };

@Schema({ timestamps: true, versionKey: false, collection: 'so_giveaways' })
export class SoGiveaway {
  @Prop({ type: Types.ObjectId, ref: 'Branch', required: true, index: true })
  branch: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'SoWeeklyOrder', required: true, index: true })
  weeklyOrder: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'SoProduct', required: true })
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

  @Prop({ type: Types.ObjectId, ref: 'Member', required: true })
  createdBy: Types.ObjectId;
}

export const SoGiveawaySchema = SchemaFactory.createForClass(SoGiveaway);

SoGiveawaySchema.virtual('totalCost').get(function () {
  return this.quantity * this.costPrice;
});

SoGiveawaySchema.index({ weeklyOrder: 1 });
SoGiveawaySchema.index({ branch: 1 });

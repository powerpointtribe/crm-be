import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type SoProductDocument = SoProduct & Document & { _id: Types.ObjectId };

@Schema({ timestamps: true, versionKey: false, collection: 'so_products' })
export class SoProduct {
  @Prop({ type: Types.ObjectId, ref: 'Branch', required: true, index: true })
  branch: Types.ObjectId;

  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ type: Number, required: true, min: 0 })
  defaultCostPrice: number;

  @Prop({ type: Number, required: true, min: 0 })
  defaultSellPrice: number;

  @Prop({ type: Boolean, default: true })
  isActive: boolean;

  @Prop({ type: Types.ObjectId, ref: 'Member', required: true })
  createdBy: Types.ObjectId;
}

export const SoProductSchema = SchemaFactory.createForClass(SoProduct);

SoProductSchema.virtual('defaultProfitMargin').get(function () {
  return this.defaultSellPrice - this.defaultCostPrice;
});

SoProductSchema.index({ branch: 1, name: 1 });
SoProductSchema.index({ branch: 1, isActive: 1 });

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';

export type GcProductDocument = GcProduct & Document & { _id: Types.ObjectId };

@Schema({ timestamps: true, versionKey: false, collection: 'gc_products' })
export class GcProduct {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', required: true, index: true })
  branch: Types.ObjectId;

  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ type: Number, required: true, min: 0 })
  defaultCostPrice: number;

  @Prop({ type: Number, required: true, min: 0 })
  defaultSellPrice: number;

  @Prop({ type: Boolean, default: true })
  isActive: boolean;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member', required: true })
  createdBy: Types.ObjectId;
}

export const GcProductSchema = SchemaFactory.createForClass(GcProduct);

GcProductSchema.virtual('defaultProfitMargin').get(function () {
  return this.defaultSellPrice - this.defaultCostPrice;
});

GcProductSchema.index({ branch: 1, name: 1 });
GcProductSchema.index({ branch: 1, isActive: 1 });

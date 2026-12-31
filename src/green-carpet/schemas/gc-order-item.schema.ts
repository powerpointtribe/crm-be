import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';

export type GcOrderItemDocument = GcOrderItem & Document & { _id: Types.ObjectId };

@Schema({ timestamps: true, versionKey: false, collection: 'gc_order_items' })
export class GcOrderItem {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'GcWeeklyOrder', required: true, index: true })
  weeklyOrder: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'GcProduct', required: true })
  product: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 1 })
  quantity: number;

  @Prop({ type: Number, required: true, min: 0 })
  costPrice: number;

  @Prop({ type: Number, required: true, min: 0 })
  sellPrice: number;
}

export const GcOrderItemSchema = SchemaFactory.createForClass(GcOrderItem);

GcOrderItemSchema.virtual('totalCost').get(function () {
  return this.quantity * this.costPrice;
});

GcOrderItemSchema.virtual('totalRevenue').get(function () {
  return this.quantity * this.sellPrice;
});

GcOrderItemSchema.virtual('profitPerUnit').get(function () {
  return this.sellPrice - this.costPrice;
});

GcOrderItemSchema.virtual('totalProfit').get(function () {
  return (this.sellPrice - this.costPrice) * this.quantity;
});

GcOrderItemSchema.index({ weeklyOrder: 1 });
GcOrderItemSchema.index({ weeklyOrder: 1, product: 1 });

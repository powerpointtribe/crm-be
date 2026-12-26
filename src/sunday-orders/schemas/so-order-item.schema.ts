import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type SoOrderItemDocument = SoOrderItem & Document & { _id: Types.ObjectId };

@Schema({ timestamps: true, versionKey: false, collection: 'so_order_items' })
export class SoOrderItem {
  @Prop({ type: Types.ObjectId, ref: 'SoWeeklyOrder', required: true, index: true })
  weeklyOrder: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'SoProduct', required: true })
  product: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 1 })
  quantity: number;

  @Prop({ type: Number, required: true, min: 0 })
  costPrice: number;

  @Prop({ type: Number, required: true, min: 0 })
  sellPrice: number;
}

export const SoOrderItemSchema = SchemaFactory.createForClass(SoOrderItem);

SoOrderItemSchema.virtual('totalCost').get(function () {
  return this.quantity * this.costPrice;
});

SoOrderItemSchema.virtual('totalRevenue').get(function () {
  return this.quantity * this.sellPrice;
});

SoOrderItemSchema.virtual('profitPerUnit').get(function () {
  return this.sellPrice - this.costPrice;
});

SoOrderItemSchema.virtual('totalProfit').get(function () {
  return (this.sellPrice - this.costPrice) * this.quantity;
});

SoOrderItemSchema.index({ weeklyOrder: 1 });
SoOrderItemSchema.index({ weeklyOrder: 1, product: 1 });

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type SoSalesEntryDocument = SoSalesEntry & Document & { _id: Types.ObjectId };

@Schema({ timestamps: true, versionKey: false, collection: 'so_sales_entries' })
export class SoSalesEntry {
  @Prop({ type: Types.ObjectId, ref: 'SoOrderItem', required: true, unique: true })
  orderItem: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 0 })
  quantitySold: number;

  @Prop({ type: Number, required: true, min: 0 })
  actualSellPrice: number;

  @Prop({ type: String })
  notes?: string;
}

export const SoSalesEntrySchema = SchemaFactory.createForClass(SoSalesEntry);

SoSalesEntrySchema.virtual('totalRevenue').get(function () {
  return this.quantitySold * this.actualSellPrice;
});

SoSalesEntrySchema.index({ orderItem: 1 });

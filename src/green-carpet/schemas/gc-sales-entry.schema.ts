import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';

export type GcSalesEntryDocument = GcSalesEntry & Document & { _id: Types.ObjectId };

@Schema({ timestamps: true, versionKey: false, collection: 'gc_sales_entries' })
export class GcSalesEntry {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'GcOrderItem', required: true, unique: true })
  orderItem: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 0 })
  quantitySold: number;

  @Prop({ type: Number, required: true, min: 0 })
  actualSellPrice: number;

  @Prop({ type: String })
  notes?: string;
}

export const GcSalesEntrySchema = SchemaFactory.createForClass(GcSalesEntry);

GcSalesEntrySchema.virtual('totalRevenue').get(function () {
  return this.quantitySold * this.actualSellPrice;
});

GcSalesEntrySchema.index({ orderItem: 1 });

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type GcCustomerDocument = GcCustomer & Document & { _id: Types.ObjectId };

@Schema({ timestamps: true, versionKey: false, collection: 'gc_customers' })
export class GcCustomer {
  @Prop({ type: Types.ObjectId, ref: 'Branch', required: true, index: true })
  branch: Types.ObjectId;

  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ trim: true })
  phone?: string;

  @Prop({ type: Date })
  birthday?: Date;

  @Prop({ type: Date })
  anniversary?: Date;

  @Prop({ type: String })
  notes?: string;

  @Prop({ type: Types.ObjectId, ref: 'Member', required: true })
  createdBy: Types.ObjectId;
}

export const GcCustomerSchema = SchemaFactory.createForClass(GcCustomer);

GcCustomerSchema.index({ branch: 1, name: 1 });
